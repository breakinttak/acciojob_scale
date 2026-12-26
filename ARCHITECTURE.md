# Architecture Deep Dive

## The One Rule That Matters Most

**Only a PostgreSQL transaction can grant stock.**

Redis may reject a request early (stale cache showing "0 available" when there's actually stock = false negative, annoying but safe), but it can NEVER approve one by itself. A stale or lost Redis cache cannot cause overselling.

## Service Responsibilities

### Gateway (Port 3000)
**Role**: Public entry point, authentication, spike protection

- JWT validation
- Rate limiting (per-user + global)
- Waiting room for flash products (queue when capacity exceeded)
- Request proxying to downstream services
- Correlation ID injection

**Tech**: Fastify, Redis (rate limit state), @fastify/rate-limit

### Catalog Service (Port 3001)
**Role**: CQRS read model, cached product lists

- Serves `GET /stores/:storeId/products` with real-time stock
- Reads from Redis cache (write-through from inventory events)
- Consumes Kafka events: `inventory.stock_updated`
- Falls back to PostgreSQL on cache miss
- Never writes to inventory (read-only)

**Tech**: Fastify, Redis (cache), Kysely (PostgreSQL), KafkaJS

### Inventory Service (Port 3002)
**Role**: Source of truth for stock, atomic reservations

- `POST /cart/reserve` - Atomic reserve with TTL
- PostgreSQL transaction with CHECK constraint (prevents oversell)
- Publishes events via outbox pattern
- Background job: expire reservations (release stock after TTL)
- Redis: early rejection cache (optional optimization, not source of truth)

**Key Query**:
```sql
BEGIN;

-- Atomic update with constraint check
UPDATE inventory 
SET available_quantity = available_quantity - $qty,
    reserved_quantity = reserved_quantity + $qty,
    version = version + 1
WHERE store_id = $1 AND product_id = $2 
  AND available_quantity >= $qty
RETURNING *;

-- Insert reservation
INSERT INTO reservations (store_id, product_id, quantity, expires_at)
VALUES ($1, $2, $qty, NOW() + INTERVAL '10 minutes')
RETURNING id;

-- Insert outbox event
INSERT INTO outbox (aggregate_type, aggregate_id, event_type, payload)
VALUES ('inventory', $product_id, 'inventory.reserved', $json);

COMMIT;
```

**Tech**: Fastify, Kysely, KafkaJS, pg

### Checkout Service (Port 3003)
**Role**: Saga orchestrator for order flow

- `POST /checkout` with Idempotency-Key
- Orchestrates: Reserve (verify) → Payment → Confirm/Compensate
- Saga state machine stored in `saga_state` table
- Idempotency: dedupe on header key (stored in `orders.idempotency_key`)
- Consumes payment webhook (signature verification)
- Compensation: release reservation on payment failure or timeout

**Saga Flow**:
```
1. Verify reservation exists and not expired
2. Create order (PENDING)
3. Call payment service
4. Wait for webhook (timeout: 30s)
   - Success: Confirm reservation → order CONFIRMED
   - Failure: Release reservation → order FAILED
5. Publish order event
```

**Tech**: Fastify, Kysely, Axios (payment calls), KafkaJS

### Payment Mock (Port 3004)
**Role**: Simulates external payment provider

- `POST /payments/initiate` - Accepts payment
- Async webhook with delay (1-5s) to test saga timeout
- Randomly fails 10% (configurable) to test compensation
- HMAC-SHA256 signature: `X-Signature: t=<timestamp>,v1=<hmac>`

**Tech**: Fastify, Axios

### Notifier Worker (No HTTP)
**Role**: Background consumer for async notifications

- Consumes: `order.confirmed`, `order.failed`, `inventory.stock_updated`
- Sends user notifications (email/SMS simulation)
- Dead-letter queue for failed messages

**Tech**: KafkaJS, Kysely

## Data Flow

### Write Path (Reserve Inventory)

```
Client
  ↓ POST /cart/reserve
Gateway (rate limit, waiting room)
  ↓ if allowed
Inventory Service
  ↓
PostgreSQL Transaction:
  1. UPDATE inventory (atomic)
  2. INSERT reservation
  3. INSERT outbox
  ↓ COMMIT
Outbox Publisher (background job)
  ↓ poll outbox WHERE published_at IS NULL
Kafka Topic: inventory.reserved
  ↓ partition key: store_id+product_id (ordering)
Catalog Consumer
  ↓ idempotent processing (check processed_events)
Redis Cache Update
```

### Read Path (Get Products)

```
Client
  ↓ GET /stores/:storeId/products
Gateway
  ↓
Catalog Service
  ↓ check Redis cache
  ├─ HIT: return cached (99% case)
  └─ MISS: query PostgreSQL → warm cache → return
```

### Checkout Saga

```
Client
  ↓ POST /checkout (Idempotency-Key: xyz)
Checkout Service
  ↓ check idempotency (orders table)
  ├─ already processed: return existing order
  └─ new request:
      1. Verify reservation active
      2. Create order (PENDING)
      3. Create saga_state (IN_PROGRESS)
      4. POST /payments/initiate
      5. Wait for webhook...
         ↓
Payment Service (async)
  ↓ after delay, random success/failure
  ↓ POST /payments/webhook (signed)
Checkout Service
  ↓ verify signature
  ├─ SUCCESS:
  │   1. Update saga_state (COMPLETED)
  │   2. Confirm reservation (call inventory)
  │   3. Update order (CONFIRMED)
  │   4. Publish order.confirmed event
  └─ FAILURE:
      1. Update saga_state (COMPENSATING)
      2. Release reservation
      3. Update order (FAILED)
      4. Publish order.failed event
```

## Event Schemas

All events use this envelope:
```json
{
  "event_id": "uuid",
  "event_type": "inventory.reserved",
  "timestamp": "ISO-8601",
  "correlation_id": "uuid",
  "version": "1",
  "payload": { /* event-specific */ }
}
```

Partition key: `store_id + product_id` ensures ordering for same product.

See `contracts/event-schemas.md` for full details.

## Outbox Pattern

**Problem**: Dual write problem - what if we update PostgreSQL but Kafka publish fails?

**Solution**: Outbox table in same transaction.

```sql
-- Service writes both in one transaction
BEGIN;
  UPDATE inventory SET available = available - 1;
  INSERT INTO outbox (event_type, payload) VALUES (...);
COMMIT;
```

Background publisher polls outbox and publishes to Kafka:
```javascript
setInterval(async () => {
  const events = await db
    .selectFrom('outbox')
    .where('published_at', 'is', null)
    .limit(100)
    .execute();

  for (const event of events) {
    await kafka.send({ topic: event.event_type, messages: [event.payload] });
    await db
      .updateTable('outbox')
      .set({ published_at: new Date() })
      .where('id', '=', event.id)
      .execute();
  }
}, 1000);
```

## Idempotency

### Checkout Idempotency
Clients send `Idempotency-Key` header. Stored in `orders.idempotency_key` (unique constraint).

```javascript
const existing = await db
  .selectFrom('orders')
  .where('idempotency_key', '=', key)
  .selectAll()
  .executeTakeFirst();

if (existing) {
  return existing; // Return cached result
}

// First time seeing this key, process normally
```

### Consumer Idempotency
Each event has unique `event_id`. Consumers check `processed_events` table.

```javascript
const alreadyProcessed = await db
  .selectFrom('processed_events')
  .where('event_id', '=', event.event_id)
  .where('consumer_name', '=', 'catalog-consumer')
  .executeTakeFirst();

if (alreadyProcessed) {
  return; // Skip, already processed
}

// Process event...
await db.insertInto('processed_events').values({
  event_id: event.event_id,
  consumer_name: 'catalog-consumer',
}).execute();
```

## Spike Protection

### 1. Rate Limiting (Gateway)
Per-user limit: 100 req/min
Global limit: 10,000 req/min

Uses Redis:
```javascript
await fastify.register(require('@fastify/rate-limit'), {
  max: 100,
  timeWindow: '1 minute',
  redis: redisClient,
});
```

### 2. Waiting Room (Gateway)
For flash products, queue excess requests:
```javascript
const concurrent = await redis.incr(`concurrent:${productId}`);
if (concurrent > MAX_CONCURRENT) {
  reply.code(429).header('Retry-After', 5);
  return { error: 'Waiting room, try again' };
}
// Process...
await redis.decr(`concurrent:${productId}`);
```

### 3. Early Rejection (Inventory + Redis)
Before hitting PostgreSQL, check Redis cache:
```javascript
const cachedStock = await redis.get(`stock:${storeId}:${productId}`);
if (cachedStock !== null && parseInt(cachedStock) < qty) {
  return reply.code(409).send({ error: 'Sold out' });
}
// Now check PostgreSQL (source of truth)
```

Safe because false negative is OK (user sees "sold out" but actually available → they retry). False positive never happens (Redis never approves, only rejects).

### 4. Circuit Breaker (Checkout → Payment)
If payment service is down, fail fast instead of piling up.

### 5. Backpressure (Kafka)
Consumers pause when overwhelmed, let queue build up instead of crashing.

## Database Schema Highlights

### Inventory Table (Critical)
```sql
CREATE TABLE inventory (
    store_id VARCHAR(50),
    product_id VARCHAR(50),
    available_quantity INT NOT NULL CHECK (available_quantity >= 0),
    reserved_quantity INT NOT NULL CHECK (reserved_quantity >= 0),
    version INT NOT NULL DEFAULT 0, -- optimistic locking
    PRIMARY KEY (store_id, product_id)
);
```

The CHECK constraint is the last line of defense against overselling at database level.

### Outbox Table
```sql
CREATE TABLE outbox (
    id BIGSERIAL PRIMARY KEY,
    aggregate_type VARCHAR(50),
    aggregate_id VARCHAR(255),
    event_type VARCHAR(100),
    event_id UUID UNIQUE,
    payload JSONB,
    created_at TIMESTAMPTZ,
    published_at TIMESTAMPTZ -- NULL until published
);

CREATE INDEX idx_outbox_published ON outbox(published_at) WHERE published_at IS NULL;
```

Index on unpublished events for fast polling.

## Observability

### Structured Logging
Every log has:
- `correlation_id`: Trace across services
- `service_name`: Which service
- `event_type`: What happened
- `duration_ms`: For performance tracking

### Prometheus Metrics (RED)
- **Rate**: Requests per second
- **Errors**: Error rate by endpoint
- **Duration**: p50, p95, p99 latency

Custom metrics:
- `inventory_reservations_total`
- `inventory_available_stock` (gauge)
- `checkout_saga_duration`
- `kafka_consumer_lag`

### Grafana Dashboards
- Service health overview
- Inventory stock levels
- Checkout success rate
- Kafka consumer lag

## Testing Strategy

### Unit Tests
- Repository layer: mock database
- Service logic: mock dependencies

### Integration Tests
- Spin up Postgres + Redis in Docker
- Test full flows (reserve → checkout)

### Load Tests (k6)
- Simulate 1,000 concurrent users
- Target: 3,000 RPS, p95 < 500ms, 0 oversell
- Verify: `confirmed_orders <= initial_stock`

### Chaos Tests
- Kill Kafka consumer mid-processing → verify recovery
- Kill Postgres during transaction → verify rollback
- Network partition between services → verify timeout handling

## Failure Modes

| Failure | Impact | Recovery |
|---------|--------|----------|
| Postgres down | No writes (503) | Auto-reconnect, reads from cache |
| Redis down | No cache, slower reads | Fallback to Postgres |
| Kafka down | Events queued in outbox | Publish when back up |
| Payment service down | Checkouts fail | Saga timeout → compensation |
| Inventory service down | No reservations | Gateway returns 503 |
| Kafka consumer crashes | Event lag builds | Auto-restart, replay from offset |

## Scaling Strategy

### Horizontal Scaling (Stateless)
- Gateway: 10+ instances behind load balancer
- Catalog: 5+ instances (read-heavy)
- Inventory: 3-5 instances (write-heavy, needs connection pool)
- Checkout: 5+ instances (saga state in DB, not memory)

### Vertical Scaling (Stateful)
- PostgreSQL: 32-64 GB RAM, NVMe SSD
- Redis: 16-32 GB RAM (cache working set)

### Database Optimization
- Read replicas for catalog queries
- PgBouncer for connection pooling
- Partitioning: `inventory` table by `store_id`

### Kafka Optimization
- Increase partitions (1 per product for high traffic)
- Consumer groups: 1 consumer per partition
- Tune `fetch.min.bytes` and `linger.ms`

## Security

- JWT tokens for user auth
- Service-to-service: shared secret (or mTLS in prod)
- Payment webhook: HMAC signature verification
- SQL injection: parameterized queries (Kysely)
- Rate limiting to prevent DDoS
- Input validation with Zod schemas

## Production Readiness Checklist

- [ ] TLS everywhere (services + Postgres + Redis + Kafka)
- [ ] Secrets in vault (not .env)
- [ ] Health checks (`/health` endpoint)
- [ ] Graceful shutdown (finish in-flight requests)
- [ ] Database migrations (versioned, idempotent)
- [ ] Kafka topic creation (automated)
- [ ] Alert rules (Prometheus → PagerDuty)
- [ ] Runbook for common incidents
- [ ] Load test results documented
- [ ] Chaos test results documented
- [ ] API documentation (OpenAPI spec)
- [ ] Event schema registry (Confluent Schema Registry)

## References

- [Outbox Pattern](https://microservices.io/patterns/data/transactional-outbox.html)
- [Saga Pattern](https://microservices.io/patterns/data/saga.html)
- [CQRS](https://martinfowler.com/bliki/CQRS.html)
- [Idempotency](https://stripe.com/docs/api/idempotent_requests)
