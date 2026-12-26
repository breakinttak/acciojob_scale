import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InventoryCache } from '../cache';
import type { AppLogger } from '@blinkut/logger';
import type Redis from 'ioredis';

describe('InventoryCache', () => {
  let cache: InventoryCache;
  let mockRedis: Redis;
  let mockLogger: AppLogger;

  beforeEach(() => {
    mockRedis = {
      get: vi.fn(),
      set: vi.fn(),
      del: vi.fn(),
    } as any;

    mockLogger = {
      info: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    } as any;

    cache = new InventoryCache(mockRedis, mockLogger);
  });

  describe('canReserve', () => {
    it('should return true when stock is available', async () => {
      (mockRedis.get as any).mockResolvedValue('100');

      const result = await cache.canReserve('store_001', 'prod_001', 10);

      expect(result).toBe(true);
      expect(mockRedis.get).toHaveBeenCalledWith('inv:store_001:prod_001');
    });

    it('should return false when stock is insufficient', async () => {
      (mockRedis.get as any).mockResolvedValue('5');

      const result = await cache.canReserve('store_001', 'prod_001', 10);

      expect(result).toBe(false);
    });

    it('should return true when cache miss (let DB decide)', async () => {
      (mockRedis.get as any).mockResolvedValue(null);

      const result = await cache.canReserve('store_001', 'prod_001', 10);

      expect(result).toBe(true);
    });

    it('should handle errors gracefully', async () => {
      (mockRedis.get as any).mockRejectedValue(new Error('Redis error'));

      const result = await cache.canReserve('store_001', 'prod_001', 10);

      expect(result).toBe(true); // Fail open
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('updateStock', () => {
    it('should update stock in cache', async () => {
      (mockRedis.set as any).mockResolvedValue('OK');

      await cache.updateStock('store_001', 'prod_001', 100, 10);

      expect(mockRedis.set).toHaveBeenCalledWith(
        'inv:store_001:prod_001',
        '100',
        'EX',
        60
      );
    });

    it('should handle errors gracefully', async () => {
      (mockRedis.set as any).mockRejectedValue(new Error('Redis error'));

      await expect(
        cache.updateStock('store_001', 'prod_001', 100, 10)
      ).resolves.toBeUndefined();

      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('invalidate', () => {
    it('should delete cache entry', async () => {
      (mockRedis.del as any).mockResolvedValue(1);

      await cache.invalidate('store_001');

      expect(mockRedis.del).toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      (mockRedis.del as any).mockRejectedValue(new Error('Redis error'));

      await expect(
        cache.invalidate('store_001')
      ).resolves.toBeUndefined();

      expect(mockLogger.error).toHaveBeenCalled();
    });
  });
});
