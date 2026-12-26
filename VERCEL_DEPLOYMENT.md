# Vercel Deployment Guide

This guide walks through deploying all Blinkut services to Vercel.

## Prerequisites

1. **Vercel Account**: Sign up at [vercel.com](https://vercel.com)
2. **Vercel CLI**: Install globally
   ```bash
   npm install -g vercel
   ```
3. **Aiven Services**: Running PostgreSQL and Kafka clusters
4. **Redis**: Running Redis instance (Upstash, Redis Labs, or self-hosted)

## Project Structure

Each service builds to a standalone `dist/` directory:

```
services/
├── gateway/dist/      # Port 3000
├── catalog/dist/      # Port 3001
├── inventory/dist/    # Port 3002
├── checkout/dist/     # Port 3003
└── payment-mock/dist/ # Port 3004
```

## Step 1: Build All Services

```bash
cd /path/to/blinkut
pnpm build
```

Verify builds:
```bash
ls -la services/*/dist/index.js
```

## Step 2: Login to Vercel

```bash
vercel login
```

This opens your browser for authentication.

## Step 3: Deploy Backend Services First

Deploy in this order: inventory → catalog → checkout → payment-mock → gateway

### 3.1 Deploy Inventory Service

```bash
cd services/inventory
vercel --prod
```

**Follow prompts**:
- Link to existing project? **N** (first time)
- Project name: `blinkut-inventory`
- Directory: `.` (current)
- Override settings? **N**

**Add environment variables** in Vercel dashboard:

```bash
# Database
POSTGRES_HOST=pg-xxx.aivencloud.com
POSTGRES_PORT=16915
POSTGRES_DB=defaultdb
POSTGRES_USER=avnadmin
POSTGRES_PASSWORD=<your-password>
POSTGRES_SSL_CA=<paste-ca-cert-content>

# Kafka
KAFKA_BROKERS=kafka-xxx.aivencloud.com:16928
KAFKA_USERNAME=avnadmin
KAFKA_PASSWORD=<your-password>
KAFKA_SSL_CA=<paste-ca-cert-content>

# Redis
REDIS_HOST=<your-redis-host>
REDIS_PORT=6379
REDIS_PASSWORD=<your-redis-password>

# Service
PORT=3002
NODE_ENV=production
LOG_LEVEL=info
ENABLE_EVAL_ENDPOINTS=false
RESERVATION_TTL_SECONDS=600
```

**Note deployment URL**: `https://blinkut-inventory.vercel.app`

### 3.2 Deploy Catalog Service

```bash
cd ../catalog
vercel --prod
```

Environment variables:

```bash
# Database
POSTGRES_HOST=pg-xxx.aivencloud.com
POSTGRES_PORT=16915
POSTGRES_DB=defaultdb
POSTGRES_USER=avnadmin
POSTGRES_PASSWORD=<your-password>
POSTGRES_SSL_CA=<paste-ca-cert-content>

# Kafka
KAFKA_BROKERS=kafka-xxx.aivencloud.com:16928
KAFKA_USERNAME=avnadmin
KAFKA_PASSWORD=<your-password>
KAFKA_SSL_CA=<paste-ca-cert-content>

# Service
PORT=3001
NODE_ENV=production
LOG_LEVEL=info
```

**Note deployment URL**: `https://blinkut-catalog.vercel.app`

### 3.3 Deploy Payment Mock Service

```bash
cd ../payment-mock
vercel --prod
```

Environment variables:

```bash
# Service
PORT=3004
NODE_ENV=production
LOG_LEVEL=info

# Webhook (update after deploying checkout)
WEBHOOK_URL=https://blinkut-checkout.vercel.app/api/payments/webhook
WEBHOOK_SECRET=<generate-random-secret>
```

**Note deployment URL**: `https://blinkut-payment-mock.vercel.app`

### 3.4 Deploy Checkout Service

```bash
cd ../checkout
vercel --prod
```

Environment variables:

```bash
# Database
POSTGRES_HOST=pg-xxx.aivencloud.com
POSTGRES_PORT=16915
POSTGRES_DB=defaultdb
POSTGRES_USER=avnadmin
POSTGRES_PASSWORD=<your-password>
POSTGRES_SSL_CA=<paste-ca-cert-content>

# Kafka
KAFKA_BROKERS=kafka-xxx.aivencloud.com:16928
KAFKA_USERNAME=avnadmin
KAFKA_PASSWORD=<your-password>
KAFKA_SSL_CA=<paste-ca-cert-content>

# Service
PORT=3003
NODE_ENV=production
LOG_LEVEL=info

# External Services
INVENTORY_SERVICE_URL=https://blinkut-inventory.vercel.app
PAYMENT_SERVICE_URL=https://blinkut-payment-mock.vercel.app

# Webhook Verification
WEBHOOK_SECRET=<same-as-payment-mock>
```

**Note deployment URL**: `https://blinkut-checkout.vercel.app`

## Step 4: Deploy Gateway (Last)

```bash
cd ../gateway
vercel --prod
```

Environment variables:

```bash
# Service
PORT=3000
NODE_ENV=production
LOG_LEVEL=info

# JWT Authentication
JWT_SECRET=<generate-strong-256-bit-secret>

# Redis (for rate limiting)
REDIS_HOST=<your-redis-host>
REDIS_PORT=6379
REDIS_PASSWORD=<your-redis-password>

# Backend Service URLs (from steps above)
INVENTORY_SERVICE_URL=https://blinkut-inventory.vercel.app
CATALOG_SERVICE_URL=https://blinkut-catalog.vercel.app
CHECKOUT_SERVICE_URL=https://blinkut-checkout.vercel.app
```

**Note deployment URL**: `https://blinkut-gateway.vercel.app`

## Step 5: Configure Custom Domain (Optional)

### Option A: Vercel Domain

Vercel provides: `https://your-project.vercel.app`

### Option B: Custom Domain

1. Go to Project Settings → Domains
2. Add domain: `api.yourdomain.com`
3. Configure DNS:
   ```
   CNAME api.yourdomain.com -> cname.vercel-dns.com
   ```
4. Wait for SSL certificate (automatic)

## Step 6: Verify Deployment

### Test Gateway

```bash
# Health check
curl https://blinkut-gateway.vercel.app/health

# Expected response:
{
  "status": "ok",
  "service": "gateway",
  "timestamp": "2024-12-27T...",
  "upstreamServices": {
    "inventory": "https://blinkut-inventory.vercel.app",
    "catalog": "https://blinkut-catalog.vercel.app",
    "checkout": "https://blinkut-checkout.vercel.app"
  }
}
```

### Test Catalog

```bash
curl https://blinkut-gateway.vercel.app/api/stores/store_001/products/prod_001
```

### Test Reserve (needs auth)

```bash
curl -H "x-user-id: user123" \
  -X POST https://blinkut-gateway.vercel.app/api/cart/reserve \
  -H "Content-Type: application/json" \
  -d '{"store_id":"store_001","product_id":"prod_001","qty":1}'
```

## Step 7: Configure SSL Certificates

Vercel automatically provisions SSL certificates for:
- *.vercel.app domains (instant)
- Custom domains (via Let's Encrypt, 1-5 minutes)

**Verify SSL**:
```bash
curl -I https://blinkut-gateway.vercel.app
# Look for: HTTP/2 200
```

## Step 8: Set Up CA Certificates

Aiven SSL certificates need to be base64 encoded for environment variables:

```bash
# Encode CA certificate
cat ca-certificate.crt | base64 -w 0 > ca-cert-base64.txt

# Or inline:
export POSTGRES_SSL_CA=$(cat ca-certificate.crt | base64 -w 0)
```

In Vercel environment variables, paste the base64 string.

Services will decode it:
```typescript
const cert = Buffer.from(process.env.POSTGRES_SSL_CA, 'base64').toString('utf-8');
```

## Step 9: Monitor Deployments

### Vercel Dashboard

- **Logs**: Real-time function logs
- **Analytics**: Request metrics
- **Errors**: Runtime error tracking

### CLI Monitoring

```bash
# View logs
vercel logs blinkut-gateway

# View deployments
vercel ls

# View specific deployment
vercel inspect <deployment-url>
```

## Step 10: Continuous Deployment

### GitHub Integration

1. Push code to GitHub
2. Connect repository in Vercel dashboard
3. Enable auto-deployment:
   - Production: `main` branch
   - Preview: Pull requests

### Manual Deployment

```bash
# Deploy all services
./deploy-all.sh

# Or individually
vercel --prod --cwd services/gateway
vercel --prod --cwd services/inventory
vercel --prod --cwd services/catalog
vercel --prod --cwd services/checkout
vercel --prod --cwd services/payment-mock
```

## Deployment Script

Create `deploy-all.sh`:

```bash
#!/bin/bash
set -e

echo "Building all services..."
pnpm build

echo "Deploying inventory service..."
cd services/inventory
vercel --prod --yes
INVENTORY_URL=$(vercel ls --prod --json | jq -r '.[0].url')
echo "Inventory: https://$INVENTORY_URL"
cd ../..

echo "Deploying catalog service..."
cd services/catalog
vercel --prod --yes
CATALOG_URL=$(vercel ls --prod --json | jq -r '.[0].url')
echo "Catalog: https://$CATALOG_URL"
cd ../..

echo "Deploying payment-mock service..."
cd services/payment-mock
vercel --prod --yes
PAYMENT_URL=$(vercel ls --prod --json | jq -r '.[0].url')
echo "Payment: https://$PAYMENT_URL"
cd ../..

echo "Deploying checkout service..."
cd services/checkout
vercel --prod --yes
CHECKOUT_URL=$(vercel ls --prod --json | jq -r '.[0].url')
echo "Checkout: https://$CHECKOUT_URL"
cd ../..

echo "Deploying gateway service..."
cd services/gateway
vercel --prod --yes
GATEWAY_URL=$(vercel ls --prod --json | jq -r '.[0].url')
echo "Gateway: https://$GATEWAY_URL"
cd ../..

echo ""
echo "Deployment complete!"
echo "Gateway URL: https://$GATEWAY_URL"
echo ""
echo "Update gateway environment variables with backend URLs:"
echo "INVENTORY_SERVICE_URL=https://$INVENTORY_URL"
echo "CATALOG_SERVICE_URL=https://$CATALOG_URL"
echo "CHECKOUT_SERVICE_URL=https://$CHECKOUT_URL"
```

Make executable:
```bash
chmod +x deploy-all.sh
```

## Environment Variables Management

### Production Secrets

Generate strong secrets:

```bash
# JWT Secret (256-bit)
openssl rand -base64 32

# Webhook Secret
openssl rand -hex 32
```

### Environment Variable Checklist

**Gateway**:
- [ ] JWT_SECRET
- [ ] REDIS_HOST, REDIS_PORT, REDIS_PASSWORD
- [ ] INVENTORY_SERVICE_URL
- [ ] CATALOG_SERVICE_URL
- [ ] CHECKOUT_SERVICE_URL

**Inventory**:
- [ ] POSTGRES_* (5 variables)
- [ ] KAFKA_* (3 variables)
- [ ] REDIS_* (3 variables)
- [ ] ENABLE_EVAL_ENDPOINTS=false

**Catalog**:
- [ ] POSTGRES_* (5 variables)
- [ ] KAFKA_* (3 variables)

**Checkout**:
- [ ] POSTGRES_* (5 variables)
- [ ] KAFKA_* (3 variables)
- [ ] INVENTORY_SERVICE_URL
- [ ] PAYMENT_SERVICE_URL
- [ ] WEBHOOK_SECRET

**Payment Mock**:
- [ ] WEBHOOK_URL
- [ ] WEBHOOK_SECRET

## Troubleshooting

### Build Failures

```bash
# Check build logs
vercel logs <deployment-url> --since 1h

# Common issues:
# 1. Missing dependencies - run pnpm install
# 2. TypeScript errors - run pnpm build locally
# 3. Missing environment variables - check Vercel dashboard
```

### Runtime Errors

```bash
# Check runtime logs
vercel logs blinkut-gateway --follow

# Common issues:
# 1. Database connection - verify POSTGRES_* variables
# 2. Kafka connection - verify KAFKA_* variables
# 3. Service URLs - verify backend service URLs are HTTPS
```

### SSL Certificate Issues

```bash
# Verify SSL
openssl s_client -connect blinkut-gateway.vercel.app:443 -showcerts

# If Aiven SSL fails:
# 1. Verify CA certificate is base64 encoded
# 2. Check POSTGRES_SSL_CA and KAFKA_SSL_CA variables
# 3. Ensure SSL mode is 'require' not 'verify-full'
```

### Rate Limiting Issues

```bash
# Test Redis connection
redis-cli -h <your-redis-host> -p 6379 -a <password> ping

# If Redis fails:
# 1. Verify REDIS_* environment variables
# 2. Check firewall rules (allow Vercel IPs)
# 3. Use Upstash Redis (Vercel-optimized)
```

## Performance Optimization

### Edge Functions (Vercel Pro)

Deploy gateway as edge function:

```json
{
  "functions": {
    "api/**/*.js": {
      "runtime": "edge"
    }
  }
}
```

### Cold Start Mitigation

1. **Increase memory**: 1024MB or 3008MB (Pro/Enterprise)
2. **Keep warm**: Health check pings every 5 minutes
3. **Cache dependencies**: Use Vercel cache API

### Database Connection Pooling

Use PgBouncer or Aiven connection pooling:

```bash
# Instead of direct connection:
POSTGRES_HOST=pg-xxx.aivencloud.com

# Use pooler:
POSTGRES_HOST=pg-xxx-pooler.aivencloud.com
```

## Cost Estimation

### Vercel Free Tier
- 100 GB bandwidth/month
- 100 hours serverless execution/month
- Unlimited deployments

### Vercel Pro ($20/month)
- 1 TB bandwidth/month
- 1,000 hours serverless execution/month
- Advanced analytics

### Aiven (Variable)
- PostgreSQL: ~$30/month (Startup plan)
- Kafka: ~$70/month (Business plan)
- Redis: ~$10/month (or use Upstash free tier)

**Total Monthly Cost**: ~$130-150 for production

## Security Checklist

- [ ] Strong JWT_SECRET (256-bit random)
- [ ] HTTPS only (enforced by Vercel)
- [ ] Environment variables in Vercel (not in code)
- [ ] SSL certificates for Aiven (not self-signed)
- [ ] Rate limiting enabled (Redis-backed)
- [ ] CORS configured (specific origins)
- [ ] No hardcoded credentials
- [ ] No test endpoints in production (ENABLE_EVAL_ENDPOINTS=false)

## Post-Deployment

1. **Test all endpoints** through gateway
2. **Monitor logs** for errors
3. **Set up alerts** (Vercel integrations)
4. **Document API URLs** for clients
5. **Update DNS** if using custom domain
6. **Enable CDN** for static assets
7. **Set up backup** strategy for database

## Support

- **Vercel Docs**: https://vercel.com/docs
- **Vercel Support**: support@vercel.com
- **Aiven Support**: support@aiven.io
- **Project Issues**: GitHub issues

## Summary

✅ Build all services locally  
✅ Deploy backend services first  
✅ Deploy gateway last  
✅ Configure environment variables  
✅ Verify all endpoints  
✅ Set up monitoring  
✅ Enable continuous deployment  

Your Blinkut platform is now live on Vercel!
