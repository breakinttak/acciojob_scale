# Blinkut API Gateway

API Gateway with rate limiting, authentication, and request proxying for the Blinkut flash-sale platform.

## Features

- **Rate Limiting**: 100 requests per minute per user (Redis-backed)
- **Authentication**: x-user-id header or JWT Bearer token
- **Request Proxying**: Routes requests to backend services
- **Health Checks**: Monitor gateway and upstream service connectivity

## Configuration

Environment variables:

```bash
PORT=3000
JWT_SECRET=your_jwt_secret_here

# Redis for rate limiting
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# Backend service URLs
INVENTORY_SERVICE_URL=http://localhost:3002
CATALOG_SERVICE_URL=http://localhost:3001
CHECKOUT_SERVICE_URL=http://localhost:3003
```

## Authentication

### Method 1: User ID Header (Development)

```bash
curl -H "x-user-id: user123" http://localhost:3000/api/cart/add
```

### Method 2: JWT Bearer Token (Production)

```bash
curl -H "Authorization: Bearer eyJhbGc..." http://localhost:3000/api/checkout
```

JWT payload should include `userId` or `sub` field:

```json
{
  "userId": "user123",
  "exp": 1735305600
}
```

## API Routes

### Public Routes (No Auth Required)

- `GET /health` - Gateway health check
- `GET /api/stores/:storeId/products/:productId` - View product details

### Protected Routes (Auth Required)

**Cart Operations (→ Inventory Service)**
- `POST /api/cart/add` - Add item to cart
- `POST /api/cart/remove` - Remove item from cart
- `GET /api/cart` - Get user's cart

**Checkout Operations (→ Checkout Service)**
- `POST /api/checkout` - Create order
- `GET /api/orders/:orderId` - Get order status

## Rate Limiting

- **Limit**: 100 requests per minute per user
- **Key**: User ID from x-user-id header or JWT token
- **Fallback**: Client IP address
- **Response**: 429 Too Many Requests when exceeded

```json
{
  "statusCode": 429,
  "error": "Too Many Requests",
  "message": "Rate limit exceeded, retry in 1 minute"
}
```

## Error Responses

### 401 Unauthorized

No authentication provided:

```json
{
  "error": "Authentication required. Provide x-user-id header or Authorization token"
}
```

Invalid JWT token:

```json
{
  "error": "Invalid or expired token"
}
```

### 429 Too Many Requests

Rate limit exceeded:

```json
{
  "statusCode": 429,
  "error": "Too Many Requests",
  "message": "Rate limit exceeded, retry in 1 minute"
}
```

## Development

```bash
# Install dependencies
pnpm install

# Start in development mode
pnpm dev

# Build for production
pnpm build

# Start production server
pnpm start
```

## Production Deployment

### Requirements

- Node.js 20+
- Redis instance (for rate limiting)
- SSL/TLS certificates (recommended)

### Environment Setup

1. Set strong JWT_SECRET in production
2. Configure Redis connection (Aiven, AWS ElastiCache, etc.)
3. Set correct backend service URLs
4. Enable HTTPS/SSL

### Vercel Deployment

The service is configured for standalone deployment:

```bash
# Build creates standalone dist/
pnpm build

# Deploy to Vercel
vercel --prod
```

Environment variables in Vercel dashboard:
- `JWT_SECRET`
- `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`
- `INVENTORY_SERVICE_URL`, `CATALOG_SERVICE_URL`, `CHECKOUT_SERVICE_URL`

## Monitoring

### Health Check

```bash
curl http://localhost:3000/health
```

Response:

```json
{
  "status": "ok",
  "service": "gateway",
  "timestamp": "2024-12-27T04:20:00.000Z",
  "upstreamServices": {
    "inventory": "http://localhost:3002",
    "catalog": "http://localhost:3001",
    "checkout": "http://localhost:3003"
  }
}
```

### Metrics

The gateway logs all requests with:
- User ID
- Method and URL
- Proxy destination
- Request duration

Use structured logging to export to monitoring systems (Datadog, New Relic, etc.)

## Security Considerations

1. **JWT Secret**: Use strong, random secret in production
2. **Rate Limiting**: Adjust limits based on traffic patterns
3. **CORS**: Configure allowed origins for production
4. **Headers**: trustProxy enabled for reverse proxy deployments
5. **Redis**: Use password authentication and SSL for Redis connection
6. **Input Validation**: Downstream services should validate all inputs

## Testing

Run end-to-end tests:

```bash
node tests/gateway-e2e-test.js
```

Tests verify:
- Health checks
- Authentication (success and failure)
- Catalog access
- Cart operations
- Checkout flow
- Order status
- Rate limiting

## Architecture

```
Client Request
      ↓
   Gateway (Port 3000)
   ├── Rate Limit Check (Redis)
   ├── Auth Verification (JWT or Header)
   └── Proxy to Backend
        ├── Catalog Service (3001) - Read operations
        ├── Inventory Service (3002) - Cart operations
        └── Checkout Service (3003) - Order operations
```

## Performance

- **Latency**: <10ms overhead for auth + rate limit check
- **Throughput**: Limited by Redis performance (10k+ req/sec)
- **Concurrency**: Fastify's async architecture handles high concurrency
- **Caching**: Rate limit state cached in Redis

## Troubleshooting

### "Redis connection error"

Check Redis connectivity:

```bash
redis-cli -h $REDIS_HOST -p $REDIS_PORT ping
```

### "Rate limit exceeded" immediately

Redis keys may be polluted. Clear rate limit keys:

```bash
redis-cli --scan --pattern 'fastify-rate-limit-*' | xargs redis-cli del
```

### JWT verification fails

Check JWT_SECRET matches between token issuer and gateway:

```javascript
const jwt = require('jsonwebtoken');
const decoded = jwt.verify(token, process.env.JWT_SECRET);
console.log(decoded);
```

### Upstream service unreachable

Verify service URLs and that services are running:

```bash
curl http://localhost:3001/health
curl http://localhost:3002/health
curl http://localhost:3003/health
```
