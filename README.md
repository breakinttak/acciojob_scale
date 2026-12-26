# Blinkut Flash Sale Platform

Production-ready flash-sale platform with zero-oversell guarantees, built with Node.js microservices, Aiven Kafka, and PostgreSQL.

## Architecture

- **Gateway** (port 3000): Rate limiting (100 req/min), JWT auth, request proxying
- **Catalog Service** (port 3001): Read-only product catalog
- **Inventory Service** (port 3002): Stock management with zero-oversell guarantees
- **Checkout Service** (port 3003): Order orchestration and payment processing
- **Payment Mock** (port 3004): Stripe-compatible payment API for testing

## Quick Start

See [QUICKSTART.md](./QUICKSTART.md) for detailed setup instructions.

```bash
# Install dependencies
pnpm install

# Build all services
pnpm build

# Start all services (requires Kafka and PostgreSQL running)
pnpm dev
```

## API Access

All requests should go through the gateway (port 3000):

```bash
# Public endpoint - no auth required
curl http://localhost:3000/api/stores/store_001/products/prod_001

# Protected endpoints - requires x-user-id header or JWT token
curl -H "x-user-id: user123" \
  -X POST http://localhost:3000/api/cart/add \
  -H "Content-Type: application/json" \
  -d '{"store_id":"store_001","product_id":"prod_001","quantity":2}'
```

## Authentication

The gateway supports two authentication methods:

1. **Development**: `x-user-id` header
2. **Production**: JWT Bearer token with `userId` or `sub` claim

See [services/gateway/README.md](./services/gateway/README.md) for details.

## Testing

```bash
# End-to-end test through gateway
node tests/gateway-e2e-test.js

# Load testing with autocannon
node tests/autocannon-test.js

# Failure scenario tests
node tests/failure-tests.js

# Unit tests
pnpm test
```

## Error Codes

1. `SOLD_OUT` - Product sold out
2. `INVALID_USER_ID` - User ID not provided
3. `INVALID_REQUEST` - Invalid request (400 BAD REQUEST)
4. `SERVER_ERROR` - Internal server error (500)

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) - System architecture and design
- [TESTING.md](./TESTING.md) - Testing strategy and test scenarios
- [PROGRESS.md](./PROGRESS.md) - Implementation progress
- [Gateway README](./services/gateway/README.md) - API Gateway documentation