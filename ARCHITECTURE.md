# Blinkut Platform Architecture

## Table of Contents
- [Overview](#overview)
- [System Architecture](#system-architecture)
- [Services](#services)
- [Data Flow](#data-flow)
- [Database Schema](#database-schema)
- [Event-Driven Architecture](#event-driven-architecture)
- [Zero-Oversell Guarantee](#zero-oversell-guarantee)
- [Technology Stack](#technology-stack)
- [Security](#security)
- [Scalability](#scalability)

## Overview

Blinkut is a production-ready flash-sale platform built with microservices architecture, designed for zero-oversell guarantees and high-throughput concurrent access.

**Key Characteristics**:
- Event-driven microservices
- Zero-oversell guarantee using PostgreSQL row-level locks
- Eventual consistency with Kafka event streaming
- API Gateway with rate limiting and authentication
- Transactional outbox pattern for reliable event publishing
- Two-tier caching (Redis + application cache)

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                           Client Layer                               │
│                    (Web, Mobile, API Clients)                        │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
                               ▼
                    ┌──────────────────────┐
                    │    API Gateway       │
                    │    (Port 3000)       │
                    │                      │
                    │  ✓ Rate Limiting     │
                    │  ✓ Authentication    │
                    │  ✓ Request Routing   │
                    │  ✓ Load Balancing    │
                    └──────────┬───────────┘
                               │
                 ┌─────────────┼─────────────┐
                 │             │             │
                 ▼             ▼             ▼
         ┌──────────┐   ┌──────────┐  ┌──────────┐
         │ Catalog  │   │Inventory │  │ Checkout │
         │ Service  │   │ Service  │  │ Service  │
         │  (3001)  │   │  (3002)  │  │  (3003)  │
         └────┬─────┘   └────┬─────┘  └────┬─────┘
              │              │             │
              │              │             │
              │         ┌────┴─────┐      │
              │         │          │      │
              ▼         ▼          ▼      ▼
         ┌────────────────────────────────────┐
         │          PostgreSQL (Aiven)        │
         │      ✓ Transactional Integrity     │
         │      ✓ Row-Level Locking           │
         │      ✓ Outbox Table                │
         └────────────────────────────────────┘

              ┌──────────┬──────────┐
              │          │          │
              ▼          ▼          ▼
         ┌────────────────────────────────────┐
         │         Kafka (Aiven)              │
         │   Topics: inventory, order, payment│
         │      ✓ Event Streaming             │
         │      ✓ Publish/Subscribe           │
         │      ✓ Event Sourcing              │
         └────────────────────────────────────┘
              │          │          │
              └────┬─────┴────┬─────┘
                   │          │
                   ▼          ▼
              ┌─────────┐  ┌─────────┐
              │ Catalog │  │Notifier │
              │Consumer │  │ Service │
              └─────────┘  └─────────┘

         ┌──────────────────────────────────┐
         │          Redis (Cache)           │
         │   ✓ Stock Level Cache            │
         │   ✓ Rate Limit Tracking          │
         └──────────────────────────────────┘

         ┌──────────────────────────────────┐
         │      Payment Mock Service        │
         │        (Port 3004)               │
         │   ✓ Stripe-Compatible API        │
         │   ✓ Webhook Simulation           │
         └──────────────────────────────────┘
```

## Services

### 1. API Gateway (Port 3000)

**Purpose**: Single entry point for all client requests

**Responsibilities**:
- Rate limiting (100 req/min per user, Redis-backed)
- Authentication (x-user-id header or JWT token)
- Request routing to backend services
- Request/response logging
- CORS handling

**Technology**: Fastify, @fastify/rate-limit, @fastify/http-proxy, ioredis

**Routes**:
- `GET /health` → Gateway health (public)
- `GET /api/stores/*` → Catalog service (public)
- `POST /api/cart/*` → Inventory service (protected)
- `POST /api/checkout` → Checkout service (protected)
- `GET /api/orders/*` → Checkout service (protected)
- `POST /api/eval/*` → Inventory service (public, dev only)

### 2. Inventory Service (Port 3002)

**Purpose**: Stock management with zero-oversell guarantees

**Responsibilities**:
- Stock reservation with TTL (10 minutes)
- Atomic reserve-and-decrement operations
- Stock level caching (Redis)
- Reservation expiry (background job)
- Event publishing via outbox pattern

**Technology**: Fastify, PostgreSQL, Redis, Kysely (query builder)

**Key Operations**:
1. **Reserve Stock**: Atomic operation with row-level locks
   ```sql
   UPDATE inventory 
   SET available_quantity = available_quantity - qty,
       reserved_quantity = reserved_quantity + qty
   WHERE product_id = ? AND store_id = ?
     AND available_quantity >= qty;
   ```

2. **Confirm Reservation**: Convert reservation to purchase
3. **Release Reservation**: Return stock (only from ACTIVE state)
4. **Expire Reservations**: Background job every 10 seconds

**Events Published**:
- `ItemReserved` → inventory topic
- `ReservationExpired` → inventory topic
- `ItemPurchased` → inventory topic

### 3. Catalog Service (Port 3001)

**Purpose**: Read-only product catalog (CQRS read model)

**Responsibilities**:
- Product and store information queries
- Real-time stock level updates from events
- Fast read operations (no writes)

**Technology**: Fastify, PostgreSQL, Kafka consumer

**Events Consumed**:
- `ItemReserved` from inventory topic
- `ItemPurchased` from inventory topic
- `ReservationExpired` from inventory topic

**Key Feature**: Eventually consistent with inventory through event replay

### 4. Checkout Service (Port 3003)

**Purpose**: Order orchestration and payment processing

**Responsibilities**:
- Order creation with saga pattern
- Payment intent creation (Stripe-compatible)
- Payment confirmation
- Order status tracking
- Webhook handling for payment events

**Technology**: Fastify, PostgreSQL, Stripe API (via payment-mock)

**Order Flow**:
1. Create order record (PENDING)
2. Create payment intent
3. Confirm payment
4. Update order status (COMPLETED/FAILED)
5. Confirm/release inventory reservation

**Events Published**:
- `OrderCreated` → order topic
- `OrderCompleted` → order topic
- `OrderFailed` → order topic

**Idempotency**: Requires `Idempotency-Key` header for checkout requests

### 5. Payment Mock Service (Port 3004)

**Purpose**: Stripe-compatible payment API for testing

**Responsibilities**:
- Payment intent creation
- Payment confirmation (90% success, 10% failure)
- Payment cancellation
- Webhook delivery to checkout service

**Technology**: Fastify, in-memory storage

**Stripe Compatibility**:
- POST `/v1/payment_intents` - Create payment intent
- POST `/v1/payment_intents/:id/confirm` - Confirm payment
- GET `/v1/payment_intents/:id` - Get payment status
- POST `/v1/payment_intents/:id/cancel` - Cancel payment

**Webhook Format** (matches checkout service):
```json
{
  "payment_id": "pi_...",
  "order_id": "order_...",
  "status": "completed|failed",
  "amount": 100000,
  "currency": "usd"
}
```

### 6. Notifier Service (Port 3005)

**Purpose**: User notifications via email, SMS, push

**Responsibilities**:
- Listen to order events
- Send order confirmation notifications
- Send payment failure notifications

**Technology**: Fastify, Kafka consumer

**Events Consumed**:
- `OrderCompleted` from order topic
- `OrderFailed` from order topic
- `PaymentCompleted` from payment topic
- `PaymentFailed` from payment topic

## Data Flow

### Complete Purchase Flow

```
1. Client → Gateway
   POST /api/cart/reserve
   Headers: x-user-id: user123

2. Gateway → Inventory Service
   - Check rate limit (Redis)
   - Verify auth
   - Forward request

3. Inventory Service
   a. Check Redis cache (early rejection)
   b. BEGIN TRANSACTION
   c. SELECT FOR UPDATE (row-level lock)
   d. UPDATE inventory (decrement available, increment reserved)
   e. INSERT reservation (ACTIVE, expires in 10 min)
   f. INSERT outbox event (ItemReserved)
   g. COMMIT
   h. Update Redis cache
   
   Response: { reservation_id, expires_at }

4. Outbox Publisher (background job)
   a. SELECT pending events from outbox
   b. Publish to Kafka (inventory topic)
   c. UPDATE outbox status to PUBLISHED

5. Catalog Consumer
   - Consume ItemReserved event
   - UPDATE catalog.products SET available_quantity = qty

6. Client → Gateway
   POST /api/checkout
   Headers: x-user-id, Idempotency-Key

7. Gateway → Checkout Service

8. Checkout Service
   a. Check idempotency (return existing if duplicate)
   b. BEGIN TRANSACTION
   c. INSERT order (PENDING status)
   d. INSERT outbox event (OrderCreated)
   e. COMMIT

9. Checkout → Payment Mock
   POST /v1/payment_intents
   { amount, currency, metadata: { order_id } }

10. Payment Mock
    - Create payment intent (requires_payment_method)
    - Return: { id, client_secret }

11. Checkout → Payment Mock
    POST /v1/payment_intents/:id/confirm
    - Simulate processing (1 second delay)
    - 90% success, 10% failure
    - Send webhook to checkout

12. Payment Mock → Checkout (webhook)
    POST /api/payments/webhook
    Headers: x-signature
    { payment_id, order_id, status: completed|failed }

13. Checkout Service (webhook handler)
    a. Verify signature
    b. BEGIN TRANSACTION
    c. UPDATE order status
    d. INSERT outbox event (OrderCompleted/OrderFailed)
    e. COMMIT
    f. Call inventory: /internal/confirm or /internal/release

14. Inventory Service (internal endpoint)
    a. BEGIN TRANSACTION
    b. UPDATE reservation status (CONFIRMED/RELEASED)
    c. UPDATE inventory (if releasing: increment available, decrement reserved)
    d. INSERT outbox event (ItemPurchased or stock update)
    e. COMMIT

15. Notifier Service
    - Consume OrderCompleted event
    - Send confirmation email/SMS
```

## Database Schema

### Inventory Service

```sql
-- Stock levels
CREATE TABLE inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id VARCHAR(255) NOT NULL,
  product_id VARCHAR(255) NOT NULL,
  available_quantity INTEGER NOT NULL CHECK (available_quantity >= 0),
  reserved_quantity INTEGER NOT NULL CHECK (reserved_quantity >= 0),
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(store_id, product_id)
);

-- Reservations with TTL
CREATE TABLE reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id VARCHAR(255) NOT NULL,
  product_id VARCHAR(255) NOT NULL,
  user_id VARCHAR(255),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status VARCHAR(50) NOT NULL CHECK (status IN ('ACTIVE', 'CONFIRMED', 'EXPIRED', 'RELEASED')),
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_reservations_expires ON reservations(expires_at) WHERE status = 'ACTIVE';
CREATE INDEX idx_reservations_product ON reservations(store_id, product_id);

-- Transactional outbox
CREATE TABLE outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type VARCHAR(255) NOT NULL,
  aggregate_id VARCHAR(255) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  published_at TIMESTAMP
);

CREATE INDEX idx_outbox_status ON outbox(status, created_at) WHERE status = 'PENDING';

-- Users (for testing)
CREATE TABLE users (
  id VARCHAR(255) PRIMARY KEY,
  token VARCHAR(255) UNIQUE NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

### Catalog Service

```sql
-- Stores
CREATE TABLE stores (
  id VARCHAR(255) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  location JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Products (read model)
CREATE TABLE products (
  id VARCHAR(255) PRIMARY KEY,
  store_id VARCHAR(255) REFERENCES stores(id),
  name VARCHAR(255) NOT NULL,
  price INTEGER NOT NULL,
  currency VARCHAR(3) DEFAULT 'USD',
  is_flash_sale BOOLEAN DEFAULT false,
  available_quantity INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_products_store ON products(store_id);
CREATE INDEX idx_products_flash_sale ON products(is_flash_sale) WHERE is_flash_sale = true;
```

### Checkout Service

```sql
-- Orders with saga
CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(255) NOT NULL,
  store_id VARCHAR(255) NOT NULL,
  status VARCHAR(50) NOT NULL CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED')),
  total_amount INTEGER NOT NULL,
  currency VARCHAR(3) DEFAULT 'USD',
  idempotency_key VARCHAR(255) UNIQUE NOT NULL,
  payment_intent_id VARCHAR(255),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Order items
CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES orders(id),
  product_id VARCHAR(255) NOT NULL,
  reservation_id UUID NOT NULL,
  quantity INTEGER NOT NULL,
  price INTEGER NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_orders_user ON orders(user_id);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_order_items_order ON order_items(order_id);

-- Outbox pattern
CREATE TABLE outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type VARCHAR(255) NOT NULL,
  aggregate_id VARCHAR(255) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  published_at TIMESTAMP
);
```

## Event-Driven Architecture

### Event Topics (Kafka)

| Topic | Events | Producers | Consumers |
|-------|--------|-----------|-----------|
| `inventory` | ItemReserved, ItemPurchased, ReservationExpired | Inventory | Catalog |
| `order` | OrderCreated, OrderCompleted, OrderFailed | Checkout | Notifier |
| `payment` | PaymentInitiated, PaymentCompleted, PaymentFailed | Payment Mock | Notifier |

### Event Schemas

**ItemReserved**:
```json
{
  "event_type": "ItemReserved",
  "aggregate_id": "res_uuid",
  "payload": {
    "reservation_id": "uuid",
    "store_id": "store_001",
    "product_id": "prod_001",
    "quantity": 2,
    "user_id": "user123",
    "expires_at": "2024-12-27T23:10:00Z"
  },
  "timestamp": "2024-12-27T23:00:00Z"
}
```

**OrderCompleted**:
```json
{
  "event_type": "OrderCompleted",
  "aggregate_id": "order_uuid",
  "payload": {
    "order_id": "uuid",
    "user_id": "user123",
    "total_amount": 259800,
    "items": [...]
  },
  "timestamp": "2024-12-27T23:05:00Z"
}
```

### Transactional Outbox Pattern

Ensures at-least-once event delivery:

1. Write business logic + event to outbox in same transaction
2. Background publisher polls outbox table
3. Publish to Kafka
4. Mark event as PUBLISHED
5. Kafka consumers handle idempotency

**Benefits**:
- No lost events (Kafka down = events queued in outbox)
- Transactional consistency
- Kafka failure doesn't block business operations

## Zero-Oversell Guarantee

### Mechanism

1. **PostgreSQL Row-Level Locking**:
   ```sql
   SELECT * FROM inventory 
   WHERE product_id = ? AND store_id = ?
   FOR UPDATE;  -- Exclusive lock
   ```

2. **Atomic Operations**:
   ```sql
   UPDATE inventory 
   SET available_quantity = available_quantity - qty,
       reserved_quantity = reserved_quantity + qty
   WHERE available_quantity >= qty;  -- CHECK constraint
   ```

3. **Two-Tier Caching**:
   - Redis cache for fast rejection (before DB)
   - Application cache for ultra-fast path
   - Cache invalidation on stock changes

4. **Reservation TTL**:
   - Reservations expire after 10 minutes
   - Background job releases expired reservations
   - Stock returned to available pool

5. **State Machine**:
   ```
   ACTIVE → CONFIRMED (purchase complete)
   ACTIVE → EXPIRED (TTL reached)
   ACTIVE → RELEASED (manual/checkout failure)
   ```

### Idempotency

- Reservations use UUID (globally unique)
- Checkout uses `Idempotency-Key` header
- Duplicate requests return existing result

## Technology Stack

### Backend
- **Runtime**: Node.js 20+
- **Framework**: Fastify (high-performance HTTP)
- **Language**: TypeScript (strict mode)
- **Database**: PostgreSQL 15 (Aiven managed)
- **Message Queue**: Kafka (Aiven managed)
- **Cache**: Redis (rate limiting, stock cache)
- **Query Builder**: Kysely (type-safe SQL)

### Infrastructure
- **Deployment**: Vercel (serverless functions)
- **Database**: Aiven PostgreSQL with SSL
- **Messaging**: Aiven Kafka with SSL
- **Monitoring**: Structured logging (JSON)
- **Package Manager**: pnpm (workspace monorepo)

### Development
- **Build**: TypeScript compiler
- **Tests**: Vitest (unit), autocannon (load), k6 (load)
- **Linting**: ESLint
- **Code Quality**: TypeScript strict mode

## Security

### Authentication
- **Development**: x-user-id header
- **Production**: JWT Bearer tokens (HS256)
  - Token contains: `{ userId, iat, exp }`
  - Verified at gateway
  - Forwarded to services via x-user-id header

### Rate Limiting
- **Mechanism**: Token bucket algorithm
- **Storage**: Redis (distributed)
- **Limit**: 100 requests/minute per user
- **Tracking**: By user ID or IP address
- **Response**: 429 Too Many Requests

### Data Protection
- **In Transit**: TLS 1.3 (HTTPS)
- **At Rest**: PostgreSQL encryption (Aiven)
- **Kafka**: SSL/TLS with CA certificate
- **PostgreSQL**: SSL/TLS with CA certificate

### Input Validation
- Request body validation at each service
- SQL injection prevention (parameterized queries)
- XSS prevention (Content-Type enforcement)

## Scalability

### Horizontal Scaling

**Stateless Services** (can scale infinitely):
- Gateway
- Catalog (read-only)
- Inventory (stateless logic, state in DB)
- Checkout (stateless logic, state in DB)

**Scaling Pattern**:
```
                    Load Balancer
                         │
           ┌─────────────┼─────────────┐
           ▼             ▼             ▼
       Gateway-1     Gateway-2     Gateway-3
           │             │             │
           └─────────────┴─────────────┘
                         │
                    PostgreSQL
                   (master-replica)
```

### Database Scaling

**Current**: Single PostgreSQL instance (Aiven)

**Future Scaling**:
1. **Read Replicas**: Catalog service reads from replicas
2. **Sharding**: Partition by store_id or region
3. **Connection Pooling**: PgBouncer for connection management

### Kafka Scaling

**Current**: 3 topics, single partition per topic

**Future Scaling**:
1. **Multiple Partitions**: Partition by store_id or product_id
2. **Consumer Groups**: Multiple consumers per topic
3. **Topic Compaction**: For state snapshots

### Caching Strategy

**L1 Cache** (Application memory):
- Stock levels (1 second TTL)
- Product catalog (5 minute TTL)

**L2 Cache** (Redis):
- Stock levels (synchronized with DB)
- Rate limit counters (1 minute TTL)

**Cache Invalidation**:
- Write-through on stock updates
- Event-driven invalidation (Kafka events)

## Monitoring and Observability

### Metrics
- Request rate (req/sec)
- Error rate (errors/min)
- Latency (p50, p95, p99)
- Stock operations (reserves/sec)
- Cache hit rate

### Logging
- Structured JSON logs
- Correlation IDs (x-correlation-id)
- Request IDs (x-request-id)
- Service name, timestamp, level

### Tracing
- Request flow through services
- Database query durations
- Kafka publish/consume latency

### Health Checks
- `/health` endpoint on each service
- Database connectivity
- Kafka connectivity
- Redis connectivity

## Deployment

### Vercel Configuration

Each service deploys as standalone:

```json
{
  "builds": [
    { "src": "dist/index.js", "use": "@vercel/node" }
  ],
  "routes": [
    { "src": "/(.*)", "dest": "dist/index.js" }
  ]
}
```

### Environment Variables

Required for each service:

```bash
# Database
POSTGRES_HOST=pg-xxx.aivencloud.com
POSTGRES_PORT=16915
POSTGRES_DB=defaultdb
POSTGRES_USER=avnadmin
POSTGRES_PASSWORD=<secret>
POSTGRES_SSL_CA=/path/to/ca-certificate.crt

# Kafka
KAFKA_BROKERS=kafka-xxx.aivencloud.com:16928
KAFKA_USERNAME=avnadmin
KAFKA_PASSWORD=<secret>
KAFKA_SSL_CA=/path/to/ca-certificate.crt

# Service Specific
PORT=3000
LOG_LEVEL=info
NODE_ENV=production
```

### Continuous Deployment

```bash
# Build
pnpm build

# Test
pnpm test

# Deploy
vercel --prod
```

## Future Enhancements

1. **Service Mesh**: Istio for service-to-service communication
2. **Circuit Breaker**: Resilience patterns for external services
3. **Distributed Tracing**: OpenTelemetry integration
4. **GraphQL Gateway**: Unified API with GraphQL
5. **Real-Time Updates**: WebSocket for live stock updates
6. **Multi-Region**: Deploy across multiple regions
7. **A/B Testing**: Feature flags and experimentation
8. **Analytics**: Real-time dashboards and reporting
9. **Machine Learning**: Demand forecasting and pricing
10. **Mobile Apps**: Native iOS and Android applications

## Summary

Blinkut is a production-grade flash-sale platform with:

✅ **Zero-oversell guarantee** via PostgreSQL row locks  
✅ **High throughput** via two-tier caching  
✅ **Eventual consistency** via Kafka events  
✅ **Reliable events** via transactional outbox  
✅ **API security** via rate limiting and JWT  
✅ **Horizontal scalability** via stateless services  
✅ **Observability** via structured logging  
✅ **Type safety** via TypeScript strict mode  

The architecture is designed for high-concurrency flash sales while maintaining data integrity and system reliability.
