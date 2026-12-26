import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import Redis from 'ioredis';
import { createLogger } from '@blinkut/logger';
import { createDatabase, DatabaseClient } from '@blinkut/database';
import { createKafkaClient } from '@blinkut/kafka-client';
import { loadInventoryConfig } from '@blinkut/config';
import { OutboxPublisher } from '@blinkut/outbox';
import { InventoryRepository } from './repository';
import { InventoryCache } from './cache';
import { ReservationExpiryJob } from './jobs';
import { registerRoutes } from './routes';

async function main() {
  const config = loadInventoryConfig();
  const logger = createLogger({
    serviceName: 'inventory',
    level: config.logLevel,
  });

  logger.info('Starting Inventory service', {
    nodeEnv: config.nodeEnv,
    port: config.port,
  });

  // Initialize database
  const db = createDatabase(config.postgres, logger);
  logger.info('Database connected');

  // Initialize test database if configured
  let testDb: DatabaseClient | null = null;
  if (config.testPostgres) {
    testDb = createDatabase(config.testPostgres, logger);
    logger.info('Test database connected', {
      host: config.testPostgres.host,
      database: config.testPostgres.database,
    });
  }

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

  // Initialize repository and cache
  const repository = new InventoryRepository(db, logger);
  const cache = new InventoryCache(redis, logger);

  // Start background jobs
  const expiryJob = new ReservationExpiryJob(repository, logger, 10000);
  expiryJob.start();

  const outboxPublisher = new OutboxPublisher(db, kafka, logger, 1000);
  await outboxPublisher.start();

  const fastify = Fastify({
    logger: false, // Use our custom logger
    requestIdHeader: 'x-correlation-id',
    requestIdLogLabel: 'correlationId',
  });

  // Register plugins
  await fastify.register(cors, {
    origin: true,
  });

  // Register routes
  registerRoutes(fastify, repository, cache, db, testDb, logger, {
    enableEvalEndpoints: config.enableEvalEndpoints,
    reservationTtlSeconds: config.reservationTtlSeconds,
  });

  // Graceful shutdown
  const shutdown = async () => {
    logger.info('Shutting down Inventory service');
    
    expiryJob.stop();
    await outboxPublisher.stop();
    
    await fastify.close();
    await kafka.disconnect();
    await redis.quit();
    await db.close();
    
    logger.info('Inventory service stopped');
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
    logger.info('Inventory service started', {
      port: config.port,
      enableEvalEndpoints: config.enableEvalEndpoints,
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
