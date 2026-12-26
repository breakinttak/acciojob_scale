# Blinkut Flash Sale Platform

Zero-oversell inventory system for high-traffic flash sales. Built for 500 dark stores handling 50,000 units across 20 products during festival spikes.

## Architecture

```
┌─────────────┐
│   Gateway   │  Rate limiting, waiting room, auth
│   :3000     │
└──────┬──────┘
       │
   ────┼────────────────────
   │   │       │          │
┌──▼───▼──┐ ┌─▼───────┐ ┌▼────────┐
│ Catalog │ │Inventory│ │Checkout │
│  :3001  │ │  :3002  │ │  :3003  │
└────┬────┘ └────┬────┘ └────┬────┘
     │           │           │
     └─────┬─────┴─────┬─────┘
           │           │
      ┌────▼───────────▼────┐
      │   Redpanda/Kafka    │
      └─────────┬───────────┘
                │
      ┌─────────▼──────────┐
      │   Notifier Worker  │
      └────────────────────┘

Storage:
- PostgreSQL: source of truth (atomic inventory updates)
- Redis: cache & early rejection (never approves, only rejects)
- Kafka: event backbone (outbox pattern)
```

## Key Design Decisions

### 1. Zero Oversell Rule
**Only PostgreSQL can grant stock.** Redis may reject early (stale cache = false negative OK), but cannot approve (false positive = oversell).

```sql
-- Atomic reserve with CHECK constraint
UPDATE inventory 
SET available_quantity = available_quantity - $qty,
    reserved_quantity = reserved_quantity + $qty
WHERE store_id = $1 AND product_id = $2 
  AND available_quantity >= $qty
RETURNING *;
```

### 2. CQRS + Outbox Pattern
- **Write path**: Inventory service → PostgreSQL transaction + outbox
- **Read path**: Catalog service reads from Redis cache, updated by Kafka events
- **No dual writes**: Outbox ensures events never lost even if Kafka is down

### 3. Saga for Checkout
Choreography: Checkout orchestrates Reserve → Payment → Confirm with compensation on failure.

### 4. Spike Protection
- **Waiting room**: Queue for flash products when capacity exceeded
- **Rate limiting**: Per-user and global
- **Backpressure**: 429 with Retry-After when overwhelmed
- **Cheap rejection**: Redis checks before PostgreSQL

## Project Structure

```
blinkut/
├── services/
│   ├── gateway/        # Public entry, auth, rate limiting, waiting room
│   ├── catalog/        # Read model (CQRS), Redis cache
│   ├── inventory/      # Source of truth, reservations with TTL
│   ├── checkout/       # Saga orchestrator, idempotency
│   ├── notifier/       # Background worker for notifications
│   └── payment-mock/   # Fake payment provider with webhooks
├── packages/
│   ├── shared-types/   # TypeScript types, event schemas
│   ├── logger/         # Pino logger with correlation IDs
│   ├── database/       # Kysely query builder, connection pool
│   └── kafka-client/   # KafkaJS wrapper for Aiven
├── contracts/
│   ├── api-spec.yml    # OpenAPI documentation
│   └── event-schemas.md # Event contracts
├── database/
│   └── migrations/     # PostgreSQL schema
├── deploy/
│   ├── docker-compose.yml
│   ├── prometheus.yml
│   └── grafana/
└── tests/
    └── load/
        └── flash-sale.js  # k6 load test
```

## Setup

### Prerequisites
- Node.js 20+
- pnpm 8+
- Docker & Docker Compose
- (Optional) k6 for load testing

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure Aiven Kafka

Create a `.env` file:

```bash
cp .env.example .env
```

Fill in your Aiven Kafka credentials:

```env
KAFKA_BROKERS=your-kafka.aivencloud.com:12345
KAFKA_SASL_USERNAME=avnadmin
KAFKA_SASL_PASSWORD=your-password
```

### 3. Start infrastructure

```bash
# Start PostgreSQL, Redis, Redpanda (local dev), Prometheus, Grafana
pnpm docker:up

# Wait for services to be healthy
docker ps
```

### 4. Run migrations

```bash
# Apply database schema
docker exec -i blinkut-postgres psql -U blinkut -d blinkut < database/migrations/01_init_schema.sql
docker exec -i blinkut-postgres psql -U blinkut -d blinkut < database/migrations/02_add_indexes.sql
```

### 5. Start services

```bash
# Development mode (hot reload)
pnpm dev

# Or build and run production
pnpm build
pnpm start
```

## API Endpoints

Base URL: `http://localhost:3000/api`

### Product Catalog
```bash
GET /stores/:storeId/products
```

### Reservation (Atomic)
```bash
POST /cart/reserve
{
  "store_id": "store_001",
  "product_id": "prod_001",
  "qty": 1
}

# 200: {"reservation_id": "uuid"}
# 409: Sold out
# 429: Rate limited (waiting room)
```

### Checkout (Idempotent Saga)
```bash
POST /checkout
Headers:
  Idempotency-Key: unique-per-request
Body:
{
  "reservation_id": "uuid"
}

# 200: {"order_id": "uuid", "status": "PENDING"}
```

### Order Status
```bash
GET /orders/:id
# 200: {"id": "uuid", "status": "CONFIRMED|PENDING|FAILED"}
```

### Payment Webhook (Signed)
```bash
POST /payments/webhook
Headers:
  X-Signature: t=<timestamp>,v1=<hmac>
```

### Test Evaluation (Enable with `ENABLE_EVAL_ENDPOINTS=true`)
```bash
POST /api/eval/setup
{
  "store_id": "store_001",
  "product_id": "prod_001",
  "stock": 100,
  "users": 1000
}
# Returns: {"users": [{"id": "...", "token": "..."}]}
```

## Load Testing

```bash
# Run k6 load test
pnpm load-test

# Or with custom parameters
k6 run tests/load/flash-sale.js \
  --env BASE_URL=http://localhost:3000 \
  --env STORE_ID=store_001 \
  --env PRODUCT_ID=prod_001
```

Expected metrics:
- **RPS**: 3,000+ sustained
- **p95 latency**: <500ms
- **Error rate**: <1%
- **Oversell**: 0 (strict requirement)

## Observability

### Logs (Structured JSON with correlation IDs)
```bash
docker logs -f blinkut-gateway
docker logs -f blinkut-inventory
```

### Metrics (Prometheus + Grafana)
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3010 (admin/admin)

Dashboards show:
- Request rate, error rate, duration (RED metrics)
- Kafka consumer lag
- PostgreSQL query latency
- Redis hit rate

### AI Ops Copilot
(To be implemented: MCP server that queries logs and metrics)

```bash
# Example query: "Why did checkout errors spike at 20:03?"
# Copilot will correlate:
# - Error logs with correlation_id
# - Prometheus alerts
# - Kafka consumer lag
# - Database slow queries
```

## Testing

```bash
# Unit tests
pnpm test

# Integration tests
pnpm test:integration

# Chaos test (kill consumer mid-flow)
pnpm test:chaos
```

## Deployment

### Docker Compose (provided)
```bash
pnpm docker:up
```

### Production Checklist
- [ ] Use Aiven Kafka (not local Redpanda)
- [ ] PostgreSQL: connection pooling (PgBouncer)
- [ ] Redis: persistent AOF for cache warming
- [ ] TLS everywhere
- [ ] Secrets management (not .env)
- [ ] Horizontal scaling (gateway, catalog)
- [ ] Database replicas for reads
- [ ] Rate limit tuning per product
- [ ] Alert rules in Prometheus

## Key Race Conditions Handled

1. **Double reservation**: Idempotency keys + optimistic locking
2. **Stock update during read**: MVCC + CHECK constraints
3. **Payment webhook replay**: Processed events table
4. **Consumer duplicate processing**: Event ID deduplication
5. **Saga timeout compensation**: TTL on reservations + cleanup job

## Consistency Model

- **Inventory**: Strong consistency (PostgreSQL single source)
- **Catalog**: Eventual consistency (target <2s lag)
- **Idempotency**: Exactly-once semantics for checkout
- **Events**: At-least-once delivery + idempotent consumers

## What Breaks First at 10x Load?

1. **Gateway rate limiting** - Add more instances, Redis Cluster
2. **PostgreSQL connections** - PgBouncer + read replicas
3. **Kafka consumer lag** - Scale consumer groups
4. **Redis memory** - Cluster mode + LRU eviction
5. **Network I/O** - CDN for catalog, regional gateways

## License

MIT
