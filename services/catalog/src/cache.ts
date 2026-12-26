import Redis from 'ioredis';
import { AppLogger } from '@blinkut/logger';
import { ProductWithStock } from './repository';

/**
 * Redis cache for catalog read model
 * Stores product lists and stock levels for fast retrieval
 */
export class CatalogCache {
  private redis: Redis;
  private logger: AppLogger;
  private ttlSeconds: number;

  constructor(redis: Redis, logger: AppLogger, ttlSeconds: number = 60) {
    this.redis = redis;
    this.logger = logger;
    this.ttlSeconds = ttlSeconds;
  }

  /**
   * Get products for a store from cache
   */
  async getProducts(storeId: string): Promise<ProductWithStock[] | null> {
    try {
      const key = this.getProductListKey(storeId);
      const cached = await this.redis.get(key);
      
      if (!cached) {
        this.logger.debug('Cache miss for product list', { storeId });
        return null;
      }

      const products = JSON.parse(cached) as ProductWithStock[];
      this.logger.debug('Cache hit for product list', { 
        storeId, 
        productCount: products.length 
      });
      
      return products;
    } catch (error) {
      this.logger.error('Failed to get products from cache', error as Error, {
        storeId,
      });
      return null; // Fallback to database
    }
  }

  /**
   * Cache product list for a store
   */
  async cacheProducts(storeId: string, products: ProductWithStock[]): Promise<void> {
    try {
      const key = this.getProductListKey(storeId);
      await this.redis.set(
        key,
        JSON.stringify(products),
        'EX',
        this.ttlSeconds
      );
      
      this.logger.debug('Cached product list', { 
        storeId, 
        productCount: products.length 
      });
    } catch (error) {
      this.logger.error('Failed to cache products', error as Error, {
        storeId,
      });
      // Non-critical - continue without cache
    }
  }

  /**
   * Update stock level for a specific product
   * This is called when inventory.stock_updated event is received
   */
  async updateStock(
    storeId: string,
    productId: string,
    availableQuantity: number,
    reservedQuantity: number
  ): Promise<void> {
    try {
      // Update the product list cache if it exists
      const listKey = this.getProductListKey(storeId);
      const cached = await this.redis.get(listKey);
      
      if (cached) {
        const products = JSON.parse(cached) as ProductWithStock[];
        const productIndex = products.findIndex((p) => p.id === productId);
        
        if (productIndex !== -1) {
          // Update stock in the cached list
          products[productIndex].available_quantity = availableQuantity;
          products[productIndex].reserved_quantity = reservedQuantity;
          
          await this.redis.set(
            listKey,
            JSON.stringify(products),
            'EX',
            this.ttlSeconds
          );
          
          this.logger.debug('Updated stock in cached product list', {
            storeId,
            productId,
            availableQuantity,
            reservedQuantity,
          });
        }
      }

      // Also cache individual product stock for direct queries
      const stockKey = this.getStockKey(storeId, productId);
      await this.redis.set(
        stockKey,
        JSON.stringify({ availableQuantity, reservedQuantity }),
        'EX',
        this.ttlSeconds
      );
      
    } catch (error) {
      this.logger.error('Failed to update stock in cache', error as Error, {
        storeId,
        productId,
      });
      // Non-critical - cache will be refreshed eventually
    }
  }

  /**
   * Invalidate cache for a store (force refresh)
   */
  async invalidate(storeId: string): Promise<void> {
    try {
      const key = this.getProductListKey(storeId);
      await this.redis.del(key);
      
      this.logger.debug('Invalidated cache for store', { storeId });
    } catch (error) {
      this.logger.error('Failed to invalidate cache', error as Error, {
        storeId,
      });
    }
  }

  /**
   * Get cache statistics
   */
  async getStats(): Promise<{ hits: number; misses: number }> {
    try {
      const info = await this.redis.info('stats');
      const hitsMatch = info.match(/keyspace_hits:(\d+)/);
      const missesMatch = info.match(/keyspace_misses:(\d+)/);
      
      return {
        hits: hitsMatch ? parseInt(hitsMatch[1], 10) : 0,
        misses: missesMatch ? parseInt(missesMatch[1], 10) : 0,
      };
    } catch (error) {
      this.logger.error('Failed to get cache stats', error as Error);
      return { hits: 0, misses: 0 };
    }
  }

  private getProductListKey(storeId: string): string {
    return `catalog:store:${storeId}:products`;
  }

  private getStockKey(storeId: string, productId: string): string {
    return `catalog:stock:${storeId}:${productId}`;
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}
