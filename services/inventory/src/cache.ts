import Redis from 'ioredis';
import { AppLogger } from '@blinkut/logger';

/**
 * Redis cache for early rejection optimization
 * IMPORTANT: Redis can only REJECT requests (false negative OK), never APPROVE them
 * This prevents stale cache from causing overselling
 */
export class InventoryCache {
  private redis: Redis;
  private logger: AppLogger;

  constructor(redis: Redis, logger: AppLogger) {
    this.redis = redis;
    this.logger = logger;
  }

  /**
   * Check if stock is available (early rejection)
   * Returns true if cache says "maybe available" (check PostgreSQL)
   * Returns false if cache says "definitely not available" (reject immediately)
   */
  async canReserve(storeId: string, productId: string, quantity: number): Promise<boolean> {
    try {
      const key = this.getStockKey(storeId, productId);
      const cached = await this.redis.get(key);
      
      if (cached === null) {
        // Cache miss - must check PostgreSQL (safe default)
        return true;
      }

      const availableQty = parseInt(cached, 10);
      
      if (availableQty < quantity) {
        this.logger.debug('Early rejection from cache', {
          storeId,
          productId,
          quantity,
          availableQty,
        });
        return false; // Reject early
      }

      // Cache says maybe available - still need to check PostgreSQL for real
      return true;
    } catch (error) {
      this.logger.error('Cache check failed, allowing request through', error as Error, {
        storeId,
        productId,
      });
      // On error, let request through to PostgreSQL (safe default)
      return true;
    }
  }

  /**
   * Update stock level in cache
   */
  async updateStock(storeId: string, productId: string, availableQty: number): Promise<void> {
    try {
      const key = this.getStockKey(storeId, productId);
      await this.redis.set(key, availableQty.toString(), 'EX', 60); // 60 second TTL
      
      this.logger.debug('Cache updated', {
        storeId,
        productId,
        availableQty,
      });
    } catch (error) {
      this.logger.error('Failed to update cache', error as Error, {
        storeId,
        productId,
      });
      // Non-critical - cache update failure doesn't break functionality
    }
  }

  /**
   * Invalidate stock cache
   */
  async invalidate(storeId: string, productId: string): Promise<void> {
    try {
      const key = this.getStockKey(storeId, productId);
      await this.redis.del(key);
    } catch (error) {
      this.logger.error('Failed to invalidate cache', error as Error, {
        storeId,
        productId,
      });
    }
  }

  private getStockKey(storeId: string, productId: string): string {
    return `stock:${storeId}:${productId}`;
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}
