import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { InventoryRepository } from './repository';
import { InventoryCache } from './cache';
import { AppLogger } from '@blinkut/logger';
import { ReserveInventoryRequest, ReserveInventoryResponse, ErrorResponse, EvalSetupRequest, EvalSetupResponse } from '@blinkut/shared-types';
import { DatabaseClient, sql } from '@blinkut/database';
import { extractUserId } from './auth';

export function registerRoutes(
  fastify: FastifyInstance,
  repository: InventoryRepository,
  cache: InventoryCache,
  db: DatabaseClient,
  logger: AppLogger,
  config: { enableEvalEndpoints: boolean; reservationTtlSeconds: number },
) {
  // Health check
  fastify.get('/health', async () => {
    const dbHealthy = await db.healthCheck();
    return {
      status: dbHealthy ? 'ok' : 'degraded',
      service: 'inventory',
      timestamp: new Date().toISOString(),
    };
  });

  // Reserve inventory (PUBLIC API)
  fastify.post<{
    Body: ReserveInventoryRequest;
    Reply: ReserveInventoryResponse | ErrorResponse;
  }>('/api/cart/reserve', async (request, reply) => {
    const { store_id, product_id, qty } = request.body;
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();
    const userId = extractUserId(request, logger, false); // Not required for reserve

    // Validation
    if (!store_id || !product_id || !qty || qty <= 0) {
      return reply.code(400).send({
        error: 'Invalid request: store_id, product_id, and positive qty required',
      });
    }

    logger.info('Reserve request received', {
      storeId: store_id,
      productId: product_id,
      quantity: qty,
      userId: userId || 'anonymous',
      correlationId,
    });

    try {
      // Step 1: Early rejection check from Redis cache (optional optimization)
      const cacheCheck = await cache.canReserve(store_id, product_id, qty);
      if (!cacheCheck) {
        logger.info('Request rejected by cache', {
          storeId: store_id,
          productId: product_id,
          quantity: qty,
          correlationId,
        });
        return reply.code(409).send({
          error: 'Product sold out',
          code: 'SOLD_OUT',
        });
      }

      // Step 2: Atomic reservation in PostgreSQL (source of truth)
      const result = await repository.reserveStock({
        storeId: store_id,
        productId: product_id,
        quantity: qty,
        userId: userId || undefined,
        ttlSeconds: config.reservationTtlSeconds,
        correlationId,
      });

      if (!result) {
        // Stock insufficient - sold out
        // Update cache to reflect sold out status
        await cache.updateStock(store_id, product_id, 0);
        
        return reply.code(409).send({
          error: 'Product sold out',
          code: 'SOLD_OUT',
        });
      }

      // Success - update cache with current stock level
      const currentStock = await repository.getStockLevel(store_id, product_id);
      if (currentStock !== null) {
        await cache.updateStock(store_id, product_id, currentStock);
      }

      return reply.code(200).send({
        reservation_id: result.reservationId,
        expires_at: result.expiresAt.toISOString(),
      });
    } catch (error) {
      logger.error('Reserve request failed', error as Error, {
        storeId: store_id,
        productId: product_id,
        quantity: qty,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Confirm reservation (INTERNAL API - called by checkout service)
  fastify.post<{
    Body: { reservation_id: string; order_id: string };
  }>('/internal/confirm', async (request, reply) => {
    const { reservation_id, order_id } = request.body;
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();

    if (!reservation_id || !order_id) {
      return reply.code(400).send({
        error: 'reservation_id and order_id required',
      });
    }

    try {
      const success = await repository.confirmReservation(reservation_id, order_id, correlationId);
      
      if (!success) {
        return reply.code(404).send({
          error: 'Reservation not found or already confirmed',
        });
      }

      return reply.code(200).send({ success: true });
    } catch (error) {
      logger.error('Confirm reservation failed', error as Error, {
        reservationId: reservation_id,
        orderId: order_id,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Release reservation (INTERNAL API - called by checkout on failure)
  fastify.post<{
    Body: { reservation_id: string; reason: string };
  }>('/internal/release', async (request, reply) => {
    const { reservation_id, reason } = request.body;
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();

    if (!reservation_id) {
      return reply.code(400).send({
        error: 'reservation_id required',
      });
    }

    try {
      const success = await repository.releaseReservation(reservation_id, reason || 'manual', correlationId);
      
      if (!success) {
        return reply.code(404).send({
          error: 'Reservation not found or already released',
        });
      }

      return reply.code(200).send({ success: true });
    } catch (error) {
      logger.error('Release reservation failed', error as Error, {
        reservationId: reservation_id,
        reason,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Test evaluation endpoint (only enabled in test mode)
  if (config.enableEvalEndpoints) {
    fastify.post<{
      Body: EvalSetupRequest;
      Reply: EvalSetupResponse | ErrorResponse;
    }>('/api/eval/setup', async (request, reply) => {
      const { store_id, product_id, stock, users: userCount } = request.body;

      logger.info('Eval setup request', {
        storeId: store_id,
        productId: product_id,
        stock,
        userCount,
      });

      try {
        await db.db.transaction().execute(async (trx) => {
          // Clear existing data
          await trx.deleteFrom('reservations').execute();
          await trx.deleteFrom('orders').execute();
          await trx.deleteFrom('inventory').execute();
          await trx.deleteFrom('users').execute();

          // Create inventory
          await trx
            .insertInto('inventory')
            .values({
              store_id,
              product_id,
              available_quantity: stock,
              reserved_quantity: 0,
              version: 0,
              updated_at: new Date(),
            })
            .execute();

          // Create users with tokens
          const users: Array<{ id: string; token: string }> = [];
          
          for (let i = 0; i < userCount; i++) {
            const userId = `user_${i.toString().padStart(4, '0')}`;
            const token = `token_${crypto.randomUUID()}`;
            
            await trx
              .insertInto('users')
              .values({
                id: userId,
                token,
                created_at: new Date(),
              })
              .execute();

            users.push({ id: userId, token });
          }

          logger.info('Eval setup complete', {
            storeId: store_id,
            productId: product_id,
            stock,
            userCount,
          });

          return users;
        });

        // Return users for load testing
        const users = await db.db
          .selectFrom('users')
          .select(['id', 'token'])
          .execute();

        return reply.code(200).send({ users });
      } catch (error) {
        logger.error('Eval setup failed', error as Error);
        return reply.code(500).send({
          error: 'Setup failed',
        });
      }
    });
  }
}
