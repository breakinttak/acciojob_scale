# Implementation TODO

Track progress on building the Blinkut flash sale platform.

## ✅ Setup (DONE)
- [x] Project structure with pnpm workspaces
- [x] Service scaffolding (gateway, catalog, inventory, checkout, payment-mock, notifier)
- [x] Shared packages (logger, database, kafka-client, shared-types)
- [x] Docker Compose with PostgreSQL, Redis, Redpanda, Prometheus, Grafana
- [x] Database schema and migrations
- [x] Contract definitions (OpenAPI, event schemas)
- [x] Documentation (README, ARCHITECTURE, QUICKSTART)
- [x] Load test skeleton (k6)
- [x] Dependencies installed

## 📦 Phase 1: Shared Infrastructure (Priority: HIGH)

### @blinkut/logger
- [ ] Pino logger with correlation ID support
- [ ] Automatic child logger with request context
- [ ] Structured JSON output
- [ ] Log level configuration from env

### @blinkut/database
- [ ] Kysely query builder setup
- [ ] PostgreSQL connection pool
- [ ] Transaction helpers
- [ ] Health check query

### @blinkut/kafka-client
- [ ] KafkaJS wrapper for Aiven (SASL_SSL)
- [ ] Producer with retry logic
- [ ] Consumer with idempotent processing helper
- [ ] Outbox publisher background job
- [ ] Dead letter queue handling

### @blinkut/shared-types
- [ ] Event type definitions (TS interfaces)
- [ ] API request/response types
- [ ] Domain model types
- [ ] Zod schemas for validation

## 🏗️ Phase 2: Core Services (Priority: CRITICAL)

### Inventory Service (MOST CRITICAL - Zero oversell depends on this)
- [ ] `POST /cart/reserve` endpoint
  - [ ] PostgreSQL atomic update with CHECK constraint
  - [ ] Optimistic locking (version field)
  - [ ] Redis early rejection cache (optional optimization)
  - [ ] Outbox event insertion in same transaction
  - [ ] Return 409 on sold out, 200 with reservation_id
- [ ] `POST /internal/confirm` (called by checkout)
  - [ ] Mark reservation as CONFIRMED
  - [ ] Publish inventory.confirmed event
- [ ] `POST /internal/release` (called by checkout on failure)
  - [ ] Return stock to available
  - [ ] Mark reservation as RELEASED
- [ ] Background job: expire reservations (every 10s)
  - [ ] Find reservations WHERE expires_at < NOW() AND status = 'ACTIVE'
  - [ ] Release stock
  - [ ] Update status to EXPIRED
- [ ] Outbox publisher (every 1s)
  - [ ] Poll unpublished events
  - [ ] Publish to Kafka
  - [ ] Mark as published
- [ ] `POST /api/eval/setup` (test endpoint, ENABLE_EVAL_ENDPOINTS=true)
  - [ ] Seed store, product, inventory, users
  - [ ] Generate JWT tokens
  - [ ] Return user list with tokens
- [ ] Prometheus metrics:
  - [ ] `inventory_reservations_total`
  - [ ] `inventory_stock_available` (gauge per product)
  - [ ] `inventory_reservation_duration_ms`

### Catalog Service (Read Model)
- [ ] `GET /stores/:storeId/products` endpoint
  - [ ] Check Redis cache first
  - [ ] On miss: query PostgreSQL, warm cache
  - [ ] Return product list with stock levels
- [ ] Kafka consumer: `inventory.stock_updated`
  - [ ] Idempotent processing (check processed_events)
  - [ ] Update Redis cache
  - [ ] Log correlation_id
- [ ] Cache invalidation strategy
  - [ ] TTL: 60 seconds
  - [ ] Explicit invalidate on inventory events
- [ ] Fallback to PostgreSQL when Redis down
- [ ] Prometheus metrics:
  - [ ] `catalog_cache_hits_total`
  - [ ] `catalog_cache_misses_total`
  - [ ] `catalog_read_duration_ms`

### Checkout Service (Saga Orchestrator)
- [ ] `POST /checkout` endpoint
  - [ ] Idempotency check (header + DB)
  - [ ] Verify reservation exists and active
  - [ ] Create order (status: PENDING)
  - [ ] Create saga_state (IN_PROGRESS)
  - [ ] Call payment service
  - [ ] Return order immediately (async payment)
- [ ] `POST /api/payments/webhook` (from payment service)
  - [ ] Verify HMAC signature
  - [ ] On success:
    - [ ] Call inventory /internal/confirm
    - [ ] Update order status: CONFIRMED
    - [ ] Update saga_state: COMPLETED
    - [ ] Publish order.confirmed event
  - [ ] On failure:
    - [ ] Call inventory /internal/release
    - [ ] Update order status: FAILED
    - [ ] Update saga_state: COMPENSATING
    - [ ] Publish order.failed event
- [ ] `GET /api/orders/:id` endpoint
  - [ ] Return order with current status
- [ ] Background job: saga timeout (every 5s)
  - [ ] Find sagas IN_PROGRESS for >30s
  - [ ] Compensate (release reservation)
  - [ ] Mark saga FAILED
- [ ] Prometheus metrics:
  - [ ] `checkout_saga_duration_ms`
  - [ ] `checkout_success_rate`
  - [ ] `checkout_compensation_total`

### Gateway Service
- [ ] Health check endpoint: `GET /health`
- [ ] Request proxying to downstream services
  - [ ] `/api/stores/*` → catalog
  - [ ] `/api/cart/*` → inventory
  - [ ] `/api/checkout` → checkout
  - [ ] `/api/orders/*` → checkout
- [ ] JWT authentication middleware
  - [ ] Verify token
  - [ ] Extract user_id
  - [ ] Inject into request headers
- [ ] Correlation ID middleware
  - [ ] Generate or forward `X-Correlation-ID`
  - [ ] Add to all logs
- [ ] Rate limiting (per-user)
  - [ ] 100 req/min per user
  - [ ] Redis-backed
  - [ ] Return 429 with Retry-After
- [ ] Waiting room for flash products
  - [ ] Check concurrent requests in Redis
  - [ ] If > MAX_CONCURRENT, return 429
  - [ ] Decrement counter after response
- [ ] Prometheus metrics:
  - [ ] `gateway_requests_total`
  - [ ] `gateway_rate_limit_hits_total`
  - [ ] `gateway_waiting_room_queued_total`

### Payment Mock Service
- [ ] `POST /payments/initiate` endpoint
  - [ ] Accept payment details
  - [ ] Generate payment_id
  - [ ] Schedule async webhook (1-5s delay)
  - [ ] Return payment_id immediately
- [ ] Background webhook sender
  - [ ] Random success/failure (90% success by default)
  - [ ] Sign webhook with HMAC-SHA256
  - [ ] POST to checkout webhook URL
  - [ ] Retry on failure (3 attempts)
- [ ] `GET /health` endpoint

### Notifier Service (Background Worker)
- [ ] Kafka consumer: `order.confirmed`
  - [ ] Send notification (log simulation)
  - [ ] Idempotent processing
- [ ] Kafka consumer: `order.failed`
  - [ ] Send failure notification
- [ ] Dead letter queue for failed processing
- [ ] Graceful shutdown (finish in-flight messages)

## 🧪 Phase 3: Testing (Priority: HIGH)

### Unit Tests
- [ ] Inventory: reservation logic
- [ ] Checkout: saga state machine
- [ ] Gateway: rate limiting logic
- [ ] Shared: logger, database helpers

### Integration Tests
- [ ] Reserve → Confirm flow (happy path)
- [ ] Reserve → Payment fail → Release (compensation)
- [ ] Idempotency: double POST with same key
- [ ] Concurrent reservations (race condition test)
- [ ] Outbox publishing

### Load Tests (k6)
- [ ] Flash sale scenario (1,000 concurrent users)
- [ ] Verify zero oversell
- [ ] Measure p95 latency
- [ ] Measure throughput (RPS)
- [ ] Run against local deployment

### Chaos Tests
- [ ] Kill Kafka consumer mid-processing
- [ ] Kill PostgreSQL during transaction
- [ ] Network partition between services
- [ ] Payment service timeout

## 📊 Phase 4: Observability (Priority: MEDIUM)

### Metrics (Prometheus)
- [ ] RED metrics for all endpoints
- [ ] Custom business metrics (stock, reservations, etc.)
- [ ] Kafka consumer lag
- [ ] Database connection pool stats

### Dashboards (Grafana)
- [ ] Service health overview
- [ ] Inventory stock levels
- [ ] Checkout success rate
- [ ] Kafka consumer lag
- [ ] Error rate by service

### AI Ops Copilot (Bonus)
- [ ] MCP server for log analysis
- [ ] Query: "Why did errors spike at X?"
- [ ] Correlate logs, metrics, traces
- [ ] Suggest root cause

### Alerts (Prometheus Alertmanager)
- [ ] High error rate (>5%)
- [ ] High latency (p95 >500ms)
- [ ] Consumer lag (>1000 messages)
- [ ] Database connection pool exhausted
- [ ] Oversell detected (should never fire!)

## 🚀 Phase 5: Deployment (Priority: MEDIUM)

### Docker
- [ ] Multi-stage builds for all services
- [ ] Optimize image size
- [ ] Health checks in Dockerfile

### Docker Compose (Local)
- [x] Already done

### Kubernetes (Optional Bonus)
- [ ] Deployment manifests
- [ ] Service discovery
- [ ] ConfigMaps and Secrets
- [ ] HPA (horizontal pod autoscaler)
- [ ] Persistent volumes for PostgreSQL
- [ ] Helm chart

### CI/CD
- [ ] GitHub Actions workflow
  - [ ] Lint
  - [ ] Test
  - [ ] Build
  - [ ] Push images
  - [ ] Deploy to staging
- [ ] Automated load tests in CI

## 📝 Phase 6: Documentation (Priority: LOW)

- [x] README.md (high-level overview)
- [x] ARCHITECTURE.md (deep dive)
- [x] QUICKSTART.md (get started in 5 min)
- [ ] RUNBOOK.md (incident response)
- [ ] API documentation (Swagger UI)
- [ ] Event catalog (schema registry)
- [ ] Load test results
- [ ] Walkthrough video/slides

## 🎁 Bonus Features (Optional)

- [ ] Fulfillment from nearest store with stock
- [ ] Restock suggestions from sales velocity
- [ ] Real-time stock dashboard (WebSocket)
- [ ] Admin API (manual stock adjustment)
- [ ] A/B testing framework (feature flags)
- [ ] Rate limiting per product (not just per user)

## Evaluation Criteria Checklist

Before submitting, verify:

- [ ] **Architecture**: Clear service boundaries, documented events (10 pts)
- [ ] **Zero oversell**: Pass concurrent load test (20 pts)
- [ ] **Saga + Idempotency**: Compensation works, no double charge (15 pts)
- [ ] **Outbox + Consumers**: No dual writes, idempotent, replayable (15 pts)
- [ ] **Spike protection**: Rate limit, waiting room, graceful degradation (10 pts)
- [ ] **Load test**: 3,000+ RPS, p95 <500ms, 0% oversell (10 pts)
- [ ] **Observability**: Correlated logs, metrics, AI copilot (10 pts)
- [ ] **Engineering**: Tests, docs, deployment (10 pts)
- [ ] **Bonus**: Any extra feature working live (+30 pts)

Total: 100 points (+ bonus)

## How to Use This TODO

1. Pick a phase
2. Mark items as you complete them: `- [x]`
3. Run tests after each phase
4. Commit frequently
5. Document decisions in ARCHITECTURE.md

Good luck! 🎯
