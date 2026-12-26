import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rawBody from 'fastify-raw-body';
import Redis from 'ioredis';
import { createLogger } from '@blinkut/logger';
import { createDatabase } from '@blinkut/database';
import { createKafkaClient } from '@blinkut/kafka-client';
import { loadCheckoutConfig } from '@blinkut/config';
import { OutboxPublisher } from '@blinkut/outbox';
import { CheckoutRepository } from './repository';
import { PaymentClient } from './clients/payment-client';
import { InventoryClient } from './clients/inventory-client';
import { WebhookVerifier } from './webhook';
import { registerRoutes } from './routes';

async function main() {
  const config = loadCheckoutConfig();
  const logger = createLogger({
    serviceName: 'checkout',
    level: config.logLevel,
  });

  logger.info('Starting Checkout service', {
    nodeEnv: config.nodeEnv,
    port: config.port,
  });

  // Initialize database
  const db = createDatabase(config.postgres, logger);
  logger.info('Database connected');

  // Initialize Redis
  const redis = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password,
    maxRetriesPerRequest: 3,
    retryStrategy: (times) => {
      const delay = Math.min(times * 50, 2000);
      return delay;
    },
  });

  redis.on('error', (err) => {
    logger.error('Redis error', err);
  });

  logger.info('Redis connected');

  // Initialize Kafka
  const kafka = createKafkaClient(config.kafka, logger);
  logger.info('Kafka client initialized');

  // Initialize repository and clients
  const repository = new CheckoutRepository(db, logger);
  const paymentClient = new PaymentClient(
    config.paymentServiceUrl,
    config.paymentApiKey,
    logger,
  );
  const inventoryClient = new InventoryClient(config.inventoryServiceUrl, logger);
  const webhookVerifier = new WebhookVerifier(config.paymentWebhookSecret, logger);

  // Start outbox publisher
  const outboxPublisher = new OutboxPublisher(db, kafka, logger, 1000);
  await outboxPublisher.start();

  // Initialize Fastify
  const fastify = Fastify({
    logger: false,
    requestIdHeader: 'x-correlation-id',
    requestIdLogLabel: 'correlationId',
  });

  // Register plugins
  await fastify.register(cors, {
    origin: true,
  });

  // Raw body for webhook signature verification
  await fastify.register(rawBody, {
    field: 'rawBody',
    global: false,
    encoding: 'utf8',
    runFirst: true,
    routes: ['/api/payments/webhook'],
  });

  // Register routes
  registerRoutes(fastify, repository, paymentClient, inventoryClient, webhookVerifier, db, logger);

  // Graceful shutdown
  const shutdown = async () => {
    logger.info('Shutting down Checkout service');
    
    await outboxPublisher.stop();
    await fastify.close();
    await kafka.disconnect();
    await redis.quit();
    await db.close();
    
    logger.info('Checkout service stopped');
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  // Start server
  try {
    await fastify.listen({
      port: config.port,
      host: '0.0.0.0',
    });
    logger.info('Checkout service started', {
      port: config.port,
    });
  } catch (err) {
    logger.error('Failed to start server', err as Error);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
