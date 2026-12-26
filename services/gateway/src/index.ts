import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import proxy from '@fastify/http-proxy';
import Redis from 'ioredis';
import jwt from 'jsonwebtoken';
import { createLogger } from '@blinkut/logger';

const PORT = parseInt(process.env.PORT || '3000', 10);
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_in_production';

const logger = createLogger({
  serviceName: 'gateway',
  level: (process.env.LOG_LEVEL as any) || 'info',
});

// Service URLs
const INVENTORY_URL = process.env.INVENTORY_SERVICE_URL || 'http://localhost:3002';
const CATALOG_URL = process.env.CATALOG_SERVICE_URL || 'http://localhost:3001';
const CHECKOUT_URL = process.env.CHECKOUT_SERVICE_URL || 'http://localhost:3003';

const fastify = Fastify({
  logger: false,
  requestIdHeader: 'x-request-id',
  trustProxy: true,
});

// Initialize Redis for rate limiting
const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD,
});

redis.on('error', (err) => {
  logger.error('Redis connection error', err);
});

// CORS
await fastify.register(cors, {
  origin: true,
  credentials: true,
});

// Rate Limiting
await fastify.register(rateLimit, {
  max: 100, // 100 requests
  timeWindow: '1 minute',
  redis,
  skipOnError: true,
  keyGenerator: (request) => {
    // Rate limit by user ID or IP
    const userId = request.headers['x-user-id'] as string;
    const ip = request.ip;
    return userId || ip;
  },
});

// Auth middleware
fastify.addHook('preHandler', async (request, reply) => {
  const publicPaths = ['/health', '/api/stores', '/api/eval'];
  const path = request.url.split('?')[0];
  
  // Skip auth for public paths
  if (publicPaths.some(p => path.startsWith(p))) {
    return;
  }

  // Check for user ID header or JWT token
  const userIdHeader = request.headers['x-user-id'];
  const userId = typeof userIdHeader === 'string' ? userIdHeader : undefined;
  const authHeaderRaw = request.headers.authorization;
  const authHeader = typeof authHeaderRaw === 'string' ? authHeaderRaw : undefined;

  if (!userId && !authHeader) {
    return reply.code(401).send({
      error: 'Authentication required. Provide x-user-id header or Authorization token',
    });
  }

  // Verify JWT if provided
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.substring(7);
      const decoded = jwt.verify(token, JWT_SECRET) as any;
      
      // Add user info to headers for downstream services
      request.headers['x-user-id'] = decoded.userId || decoded.sub;
      
      logger.debug('JWT verified', {
        userId: decoded.userId || decoded.sub,
      });
    } catch (error) {
      logger.warn('Invalid JWT token', {
        error: (error as Error).message,
      });
      return reply.code(401).send({
        error: 'Invalid or expired token',
      });
    }
  }
});

// Health check
fastify.get('/health', async () => ({
  status: 'ok',
  service: 'gateway',
  timestamp: new Date().toISOString(),
  upstreamServices: {
    inventory: INVENTORY_URL,
    catalog: CATALOG_URL,
    checkout: CHECKOUT_URL,
  },
}));

// Proxy to Catalog service (read operations - higher rate limit)
await fastify.register(proxy, {
  upstream: CATALOG_URL,
  prefix: '/api/stores',
  rewritePrefix: '/api/stores',
  http2: false,
  preHandler: async (request, reply) => {
    const userIdHeader = request.headers['x-user-id'];
    const userId = typeof userIdHeader === 'string' ? userIdHeader : undefined;
    logger.debug('Proxying to catalog', {
      method: request.method,
      url: request.url,
      userId,
    });
  },
});

// Proxy to Inventory service (write operations - standard rate limit)
await fastify.register(proxy, {
  upstream: INVENTORY_URL,
  prefix: '/api/cart',
  rewritePrefix: '/api/cart',
  http2: false,
  preHandler: async (request, reply) => {
    const userIdHeader = request.headers['x-user-id'];
    const userId = typeof userIdHeader === 'string' ? userIdHeader : undefined;
    logger.debug('Proxying to inventory', {
      method: request.method,
      url: request.url,
      userId,
    });
  },
});

// Proxy to Inventory service - evaluation endpoints
await fastify.register(proxy, {
  upstream: INVENTORY_URL,
  prefix: '/api/eval',
  rewritePrefix: '/api/eval',
  http2: false,
  preHandler: async (request, reply) => {
    const userIdHeader = request.headers['x-user-id'];
    const userId = typeof userIdHeader === 'string' ? userIdHeader : undefined;
    logger.debug('Proxying to inventory (eval)', {
      method: request.method,
      url: request.url,
      userId,
    });
  },
});

// Proxy to Checkout service (critical operations - standard rate limit)
await fastify.register(proxy, {
  upstream: CHECKOUT_URL,
  prefix: '/api/checkout',
  rewritePrefix: '/api/checkout',
  http2: false,
  preHandler: async (request, reply) => {
    const userIdHeader = request.headers['x-user-id'];
    const userId = typeof userIdHeader === 'string' ? userIdHeader : undefined;
    logger.debug('Proxying to checkout', {
      method: request.method,
      url: request.url,
      userId,
    });
  },
});

// Proxy to Checkout service (order status)
await fastify.register(proxy, {
  upstream: CHECKOUT_URL,
  prefix: '/api/orders',
  rewritePrefix: '/api/orders',
  http2: false,
  preHandler: async (request, reply) => {
    const userIdHeader = request.headers['x-user-id'];
    const userId = typeof userIdHeader === 'string' ? userIdHeader : undefined;
    logger.debug('Proxying to checkout for orders', {
      method: request.method,
      url: request.url,
      userId,
    });
  },
});

// Start server
try {
  await fastify.listen({ port: PORT, host: '0.0.0.0' });
  logger.info('Gateway started', {
    port: PORT,
    rateLimitMax: 100,
    rateLimitWindow: '1 minute',
  });
} catch (error) {
  logger.error('Failed to start gateway', error as Error);
  process.exit(1);
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  await redis.quit();
  await fastify.close();
  process.exit(0);
});
