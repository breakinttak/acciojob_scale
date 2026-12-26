# Blinkut Project Summary

## What Was Created

A complete **Node.js monorepo** structure for a zero-oversell flash sale platform using **pnpm workspaces** (not Turbo, as requested). The project is configured for **Aiven Kafka** in production with **local Redpanda** for development.

## Project Structure

```
blinkut/
├── services/           # 6 microservices
│   ├── gateway/        # Public entry: auth, rate limiting, waiting room
│   ├── catalog/        # Read model (CQRS) with Redis cache
│   ├── inventory/      # Source of truth, atomic reservations
│   ├── checkout/       # Saga orchestrator
│   ├── payment-mock/   # Fake payment provider
│   └── notifier/       # Background worker
├── packages/           # 4 shared libraries
│   ├── shared-types/   # TypeScript types, event schemas
│   ├── logger/         # Pino logger with correlation IDs
│   ├── database/       # Kysely query builder
│   └── kafka-client/   # KafkaJS wrapper for Aiven
├── contracts/          # API documentation
│   ├── api-spec.yml    # OpenAPI spec
│   └── event-schemas.md # Event contracts
├── database/           # PostgreSQL schema
│   └── migrations/     # SQL migrations
├── deploy/             # Deployment configurations
│   ├── docker-compose.yml
│   ├── prometheus.yml
│   └── grafana/
├── tests/              # Load testing
│   └── load/
│       └── flash-sale.js  # k6 load test
└── scripts/            # Utility scripts
    ├── health-check.sh
    ├── setup-aiven-kafka.sh
    └── db-reset.sh
```

## Services Overview

| Service | Port | Role | Key Tech |
|---------|------|------|----------|
| **Gateway** | 3000 | Public entry, auth, rate limiting, waiting room | Fastify, Redis, JWT |
| **Catalog** | 3001 | Read model (CQRS), Redis cache, Kafka consumer | Fastify, Redis, Kysely, KafkaJS |
| **Inventory** | 3002 | **Source of truth**, atomic reservations, outbox | Fastify, PostgreSQL, Kysely, KafkaJS |
| **Checkout** | 3003 | Saga orchestrator, idempotency | Fastify, PostgreSQL, Axios, KafkaJS |
| **Payment Mock** | 3004 | Fake payment provider, webhooks | Fastify, Axios |
| **Notifier** | - | Background worker for notifications | KafkaJS, Kysely |

## Key Architecture Decisions

### 1. The Golden Rule
**Only PostgreSQL can grant stock.** Redis may reject early (false negative = safe) but never approves (false positive = oversell).

### 2. Zero Oversell Strategy
```sql
-- Atomic update with CHECK constraint
UPDATE inventory 
SET available_quantity = available_quantity - $qty,
    reserved_quantity = reserved_quantity + $qty
WHERE store_id = $1 AND product_id = $2 
  AND available_quantity >= $qty
```

### 3. Event-Driven with Outbox Pattern
- Write path: PostgreSQL transaction + outbox (no dual writes)
- Read path: Catalog reads from Redis cache (updated by Kafka events)
- Target lag: <2 seconds

### 4. Saga for Checkout
Choreography: Reserve → Payment → Confirm (with compensation on failure)

### 5. Spike Protection
- Waiting room for flash products
- Rate limiting (per-user + global)
- Backpressure (429 with Retry-After)
- Early rejection from Redis cache

## Technology Stack

### Core
- **Runtime**: Node.js 20+
- **Language**: TypeScript
- **Package Manager**: pnpm 8+ (workspaces)
- **HTTP Framework**: Fastify
- **Database**: PostgreSQL 16 (with Kysely query builder)
- **Cache**: Redis 7
- **Message Broker**: Kafka (Aiven in prod, Redpanda locally)

### Shared Libraries
- **Logger**: Pino (structured JSON)
- **Kafka Client**: KafkaJS (SASL_SSL for Aiven)
- **Database**: Kysely (type-safe SQL builder)
- **Validation**: Zod (to be implemented)

### Observability
- **Metrics**: Prometheus + prom-client
- **Dashboards**: Grafana
- **Logs**: Structured JSON with correlation IDs
- **Tracing**: (to be implemented)

### Testing
- **Unit/Integration**: Vitest
- **Load Testing**: k6

### Infrastructure
- **Local Dev**: Docker Compose (PostgreSQL, Redis, Redpanda, Prometheus, Grafana)
- **Production**: Kubernetes (optional, manifests to be created)
- **Kafka**: Aiven managed service

## Database Schema Highlights

### Core Tables
- `inventory` - Source of truth with CHECK constraints
- `reservations` - TTL-based with status tracking
- `orders` - With idempotency_key (unique constraint)
- `saga_state` - Tracks checkout saga progress
- `outbox` - Event publishing (no dual writes)
- `processed_events` - Consumer idempotency

### Constraints
```sql
CONSTRAINT available_quantity_check CHECK (available_quantity >= 0)
CONSTRAINT reserved_quantity_check CHECK (reserved_quantity >= 0)
```

## Configuration

### Environment Variables
All services configured via `.env` (see `.env.example`)

**Aiven Kafka Configuration**:
```env
KAFKA_BROKERS=your-kafka.aivencloud.com:12345
KAFKA_SASL_USERNAME=avnadmin
KAFKA_SASL_PASSWORD=your-password
KAFKA_SASL_MECHANISM=SCRAM-SHA-256
KAFKA_SECURITY_PROTOCOL=SASL_SSL
```

**Local Development** (Redpanda):
```env
KAFKA_BROKERS=localhost:9092
```

## API Endpoints (Contract)

### Product Catalog
```
GET /api/stores/:storeId/products
```

### Reservation (Atomic)
```
POST /api/cart/reserve
Body: {"store_id": "...", "product_id": "...", "qty": 1}
Returns: 200 {"reservation_id": "uuid"} | 409 Sold out | 429 Rate limited
```

### Checkout (Idempotent)
```
POST /api/checkout
Headers: Idempotency-Key: <unique>
Body: {"reservation_id": "uuid"}
Returns: 200 {"order_id": "uuid", "status": "PENDING"}
```

### Order Status
```
GET /api/orders/:id
Returns: 200 {"id": "uuid", "status": "CONFIRMED|PENDING|FAILED"}
```

### Payment Webhook
```
POST /api/payments/webhook
Headers: X-Signature: t=<timestamp>,v1=<hmac>
```

### Test Evaluation (dev only)
```
POST /api/eval/setup
Body: {"store_id": "...", "product_id": "...", "stock": 100, "users": 1000}
Returns: {"users": [{"id": "...", "token": "..."}]}
```

## Event Schemas

All events follow this envelope:
```json
{
  "event_id": "uuid",
  "event_type": "inventory.reserved",
  "timestamp": "ISO-8601",
  "correlation_id": "uuid",
  "version": "1",
  "payload": {}
}
```

**Kafka Topics** (partition key: `store_id + product_id`):
- `inventory.reserved`
- `inventory.confirmed`
- `inventory.released`
- `inventory.stock_updated`
- `order.created`
- `order.confirmed`
- `order.failed`
- `payment.initiated`
- `payment.succeeded`
- `payment.failed`

## NPM Scripts

```bash
# Development
pnpm dev              # Start all services with hot reload
pnpm build            # Build all services
pnpm test             # Run all tests
pnpm lint             # Lint all code

# Docker
pnpm docker:up        # Start infrastructure
pnpm docker:down      # Stop infrastructure
pnpm docker:logs      # Follow logs

# Load testing
pnpm load-test        # Run k6 load test

# Utilities
./scripts/health-check.sh           # Check all services
./scripts/db-reset.sh               # Reset database (deletes data!)
./scripts/setup-aiven-kafka.sh      # List Aiven topics to create
```

## What's Implemented vs To-Do

### ✅ Completed
- [x] Complete project structure
- [x] pnpm workspace configuration
- [x] All service scaffolding with package.json
- [x] Database schema with migrations
- [x] Docker Compose with all infrastructure
- [x] Dockerfiles for all services
- [x] API contract documentation (OpenAPI)
- [x] Event schema documentation
- [x] Load test skeleton (k6)
- [x] Observability setup (Prometheus, Grafana)
- [x] Comprehensive documentation (README, ARCHITECTURE, QUICKSTART, TODO)
- [x] Dependencies installed

### ❌ To Implement (see TODO.md)
- [ ] All service business logic
- [ ] Shared packages (logger, database, kafka-client)
- [ ] API endpoints
- [ ] Saga orchestration
- [ ] Outbox publisher
- [ ] Kafka consumers
- [ ] Rate limiting and waiting room
- [ ] Tests (unit, integration, load)
- [ ] Grafana dashboards
- [ ] AI Ops copilot

## Quick Start

```bash
# 1. Install dependencies
pnpm install

# 2. Configure Aiven Kafka (or use local Redpanda)
cp .env.example .env
# Edit .env with your Aiven credentials

# 3. Start infrastructure
pnpm docker:up

# 4. Run migrations
docker exec -i blinkut-postgres psql -U blinkut -d blinkut < database/migrations/01_init_schema.sql
docker exec -i blinkut-postgres psql -U blinkut -d blinkut < database/migrations/02_add_indexes.sql

# 5. Start services (after implementation)
pnpm dev
```

## Load Test Goals

- **Throughput**: 3,000+ requests per second
- **Latency**: p95 < 500ms
- **Error Rate**: < 1%
- **Oversell**: 0 (zero tolerance)

## Evaluation Criteria (100 points)

| Area | Points |
|------|--------|
| Architecture & contracts | 10 |
| Zero oversell under concurrency | 20 |
| Saga & idempotency | 15 |
| Outbox & consumers | 15 |
| Spike protection & caching | 10 |
| Load test evidence | 10 |
| Observability & AI ops | 10 |
| Engineering (tests, docs, deployment) | 10 |
| **Bonus features** | +30 |

## Next Steps

1. **Implement shared packages** (logger, database, kafka-client)
2. **Build Inventory service** (most critical - zero oversell depends on it)
3. **Build Catalog service** (read model)
4. **Build Checkout service** (saga orchestration)
5. **Build Gateway** (rate limiting, waiting room)
6. **Build Payment Mock** (webhook simulation)
7. **Build Notifier** (background worker)
8. **Write tests** (unit, integration, load)
9. **Run load tests** (verify zero oversell)
10. **Create Grafana dashboards**

Refer to `TODO.md` for detailed implementation checklist.

## Important Notes

### Why pnpm Workspaces (not Turbo)?
- Lighter weight, simpler configuration
- Built-in workspace features sufficient for this project
- No need for Turbo's caching for initial implementation

### Why Aiven Kafka?
- Managed service (no ops overhead)
- Production-ready with high availability
- Compatible with standard Kafka protocol
- Easy to configure with SASL_SSL

### Why This Architecture?
- **Microservices**: Clear separation of concerns, independent scaling
- **CQRS**: Separate read/write models for performance
- **Event-driven**: Loose coupling, audit trail, eventual consistency
- **Outbox pattern**: No dual writes, guaranteed event delivery
- **Saga pattern**: Distributed transactions with compensation

## Documentation

- **README.md** - High-level overview and setup
- **ARCHITECTURE.md** - Deep dive into design decisions
- **QUICKSTART.md** - Get started in 5 minutes
- **TODO.md** - Implementation checklist
- **PROJECT_SUMMARY.md** - This file
- **contracts/api-spec.yml** - OpenAPI specification
- **contracts/event-schemas.md** - Event contracts

## Resources

- PostgreSQL: http://localhost:5432
- Redis: http://localhost:6379
- Redpanda (Kafka): http://localhost:9092
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3010 (admin/admin)
- Gateway: http://localhost:3000
- Catalog: http://localhost:3001
- Inventory: http://localhost:3002
- Checkout: http://localhost:3003
- Payment Mock: http://localhost:3004

## Troubleshooting

See `QUICKSTART.md` for common issues and solutions.

## License

MIT

---

**Created**: December 2024  
**Status**: Structure complete, implementation pending  
**Next**: Start with Phase 1 (Shared Infrastructure) in TODO.md
