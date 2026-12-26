# Quick Start Guide

Get Blinkut running in 5 minutes.

## 1. Prerequisites

```bash
# Check versions
node --version   # Should be 20+
pnpm --version   # Should be 8+
docker --version
```

## 2. Clone and Install

```bash
cd blinkut
pnpm install
```

## 3. Configure Environment

```bash
# Copy the example env file
cp .env.example .env

# Edit .env and add your Aiven Kafka credentials
nano .env
```

**Required for production Aiven Kafka**:
```env
KAFKA_BROKERS=your-kafka-instance.aivencloud.com:12345
KAFKA_SASL_USERNAME=avnadmin
KAFKA_SASL_PASSWORD=your-password-here
KAFKA_SASL_MECHANISM=SCRAM-SHA-256
KAFKA_SECURITY_PROTOCOL=SASL_SSL
```

**For local development** (using Redpanda in Docker):
```env
# Just use localhost, docker-compose will handle it
KAFKA_BROKERS=localhost:9092
```

## 4. Start Infrastructure

```bash
# Start PostgreSQL, Redis, Redpanda (local Kafka), Prometheus, Grafana
pnpm docker:up

# Wait 30 seconds for services to initialize
# Check all containers are healthy
docker ps
```

You should see:
- `blinkut-postgres` (healthy)
- `blinkut-redis` (healthy)
- `blinkut-redpanda` (healthy)
- `blinkut-prometheus` (up)
- `blinkut-grafana` (up)

## 5. Initialize Database

```bash
# Apply migrations
docker exec -i blinkut-postgres psql -U blinkut -d blinkut < database/migrations/01_init_schema.sql
docker exec -i blinkut-postgres psql -U blinkut -d blinkut < database/migrations/02_add_indexes.sql

# Verify
docker exec -it blinkut-postgres psql -U blinkut -d blinkut -c "\dt"
```

You should see tables: `stores`, `products`, `inventory`, `reservations`, `orders`, `outbox`, etc.

## 6. Start All Services

```bash
# Development mode (hot reload)
pnpm dev
```

This will start all 6 services concurrently:
- Gateway: http://localhost:3000
- Catalog: http://localhost:3001
- Inventory: http://localhost:3002
- Checkout: http://localhost:3003
- Payment Mock: http://localhost:3004
- Notifier: (background worker, no HTTP)

## 7. Test the System

### Health Check
```bash
curl http://localhost:3000/health
# Should return: {"status":"ok"}
```

### Get Products
```bash
curl http://localhost:3000/api/stores/store_001/products
```

### Reserve Inventory (needs implementation first)
```bash
curl -X POST http://localhost:3000/api/cart/reserve \
  -H "Content-Type: application/json" \
  -d '{
    "store_id": "store_001",
    "product_id": "prod_001",
    "qty": 1
  }'
```

## 8. Access Observability Tools

### Prometheus (Metrics)
http://localhost:9090

### Grafana (Dashboards)
http://localhost:3010
- Username: `admin`
- Password: `admin`

### View Logs
```bash
# Gateway logs
docker logs -f blinkut-gateway

# All services
pnpm docker:logs
```

## 9. Run Load Test (after implementation)

```bash
# Install k6 if not already
# macOS: brew install k6
# Linux: wget https://github.com/grafana/k6/releases/download/v0.48.0/k6-v0.48.0-linux-amd64.tar.gz

# Run test
pnpm load-test
```

## Troubleshooting

### Services won't start
```bash
# Check if ports are available
lsof -i :3000
lsof -i :5432
lsof -i :6379

# Kill conflicting processes or change ports in .env
```

### Database connection refused
```bash
# Wait longer for PostgreSQL to be ready
docker logs blinkut-postgres

# Restart
pnpm docker:down
pnpm docker:up
```

### Kafka errors (local Redpanda)
```bash
# Check Redpanda logs
docker logs blinkut-redpanda

# Verify broker is reachable
docker exec -it blinkut-redpanda rpk cluster info
```

### Kafka errors (Aiven)
```bash
# Test connection with kafkacat or rpk
docker run --rm -it edenhill/kcat:1.7.1 \
  -b your-kafka.aivencloud.com:12345 \
  -X security.protocol=SASL_SSL \
  -X sasl.mechanisms=SCRAM-SHA-256 \
  -X sasl.username=avnadmin \
  -X sasl.password=your-password \
  -L
```

### Clean slate
```bash
# Stop everything
pnpm docker:down

# Remove volumes (WARNING: deletes all data)
docker volume rm $(docker volume ls -q | grep blinkut)

# Start fresh
pnpm docker:up
```

## Next Steps

Now you're ready to implement the services!

1. **Shared packages**: Implement logger, database client, Kafka wrapper
2. **Inventory service**: The source of truth (most critical)
3. **Catalog service**: Read model consumer
4. **Checkout service**: Saga orchestration
5. **Gateway**: Rate limiting and waiting room
6. **Payment mock**: Webhook simulation
7. **Notifier**: Background worker

Refer to `ARCHITECTURE.md` for detailed design decisions.

## Production Deployment

For production with Aiven Kafka:

1. Update `.env` with real Aiven credentials
2. Build Docker images: `pnpm build`
3. Push to registry
4. Deploy with Kubernetes (see `/deploy` for manifests)
5. Set up monitoring alerts
6. Run load tests against staging

Good luck! 🚀
