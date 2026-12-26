import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import Redis from 'ioredis';
import { createLogger } from '@blinkut/logger';
import { createDatabase } from '@blinkut/database';
import { createKafkaClient } from '@blinkut/kafka-client';
import { loadCatalogConfig } from '@blinkut/config';
import { CatalogRepository } from './repository';
import { CatalogCache } from './cache';
import { InventoryEventsConsumer } from './consumer';
import { registerRoutes } from './routes';

async function main() {
  const config = loadCatalogConfig();
  const logger = createLogger({
    serviceName: 'catalog',
    level: config.logLevel,
  });

  logger.info('Starting Catalog service', {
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

  // Initialize repository and cache
  const repository = new CatalogRepository(db, logger);
  const cache = new CatalogCache(redis, logger, config.cacheTtlSeconds);

  // Start Kafka consumer for inventory events
  const consumer = new InventoryEventsConsumer(kafka, cache, repository, logger);
  await consumer.start();
  logger.info('Kafka consumer started');

  // Initialize Fastify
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
  registerRoutes(fastify, repository, cache, db, logger);

  // Graceful shutdown
  const shutdown = async () => {
    logger.info('Shutting down Catalog service');
    
    await fastify.close();
    await kafka.disconnect();
    await redis.quit();
    await db.close();
    
    logger.info('Catalog service stopped');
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
    logger.info('Catalog service started', {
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
