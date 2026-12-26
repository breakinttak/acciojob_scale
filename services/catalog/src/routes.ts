import { FastifyInstance } from 'fastify';
import { CatalogRepository, ProductWithStock } from './repository';
import { CatalogCache } from './cache';
import { AppLogger } from '@blinkut/logger';
import { DatabaseClient } from '@blinkut/database';
import { ApiProduct, ProductListResponse, ErrorResponse } from '@blinkut/shared-types';

export function registerRoutes(
  fastify: FastifyInstance,
  repository: CatalogRepository,
  cache: CatalogCache,
  db: DatabaseClient,
  logger: AppLogger,
) {
  // Health check
  fastify.get('/health', async () => {
    const dbHealthy = await db.healthCheck();
    return {
      status: dbHealthy ? 'ok' : 'degraded',
      service: 'catalog',
      timestamp: new Date().toISOString(),
    };
  });

  // Get products for a store (PUBLIC API)
  fastify.get<{
    Params: { storeId: string };
    Reply: ProductListResponse | ErrorResponse;
  }>('/api/stores/:storeId/products', async (request, reply) => {
    const { storeId } = request.params;
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();

    logger.info('Get products request', {
      storeId,
      correlationId,
    });

    try {
      // Step 1: Try cache first (99% of requests hit cache)
      let products = await cache.getProducts(storeId);
      
      if (products === null) {
        // Step 2: Cache miss - fetch from database
        logger.info('Cache miss, fetching from database', {
          storeId,
          correlationId,
        });
        
        products = await repository.getProductsForStore(storeId);
        
        // Step 3: Warm cache for next request
        if (products.length > 0) {
          await cache.cacheProducts(storeId, products);
        }
      }

      // Convert to API format
      const apiProducts: ApiProduct[] = products.map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        is_flash_sale: p.is_flash_sale,
        store_id: p.store_id,
        available_quantity: p.available_quantity,
      }));

      return reply.code(200).send({
        products: apiProducts,
        store_id: storeId,
      });
    } catch (error) {
      logger.error('Failed to get products', error as Error, {
        storeId,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Get single product (optional, for direct queries)
  fastify.get<{
    Params: { storeId: string; productId: string };
    Reply: ApiProduct | ErrorResponse;
  }>('/api/stores/:storeId/products/:productId', async (request, reply) => {
    const { storeId, productId } = request.params;
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();

    logger.info('Get product request', {
      storeId,
      productId,
      correlationId,
    });

    try {
      const product = await repository.getProduct(storeId, productId);
      
      if (!product) {
        return reply.code(404).send({
          error: 'Product not found',
        });
      }

      const apiProduct: ApiProduct = {
        id: product.id,
        name: product.name,
        price: product.price,
        is_flash_sale: product.is_flash_sale,
        store_id: product.store_id,
        available_quantity: product.available_quantity,
      };

      return reply.code(200).send(apiProduct);
    } catch (error) {
      logger.error('Failed to get product', error as Error, {
        storeId,
        productId,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Cache stats endpoint (for monitoring)
  fastify.get('/internal/cache-stats', async (request, reply) => {
    try {
      const stats = await cache.getStats();
      return reply.code(200).send(stats);
    } catch (error) {
      logger.error('Failed to get cache stats', error as Error);
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });
}
