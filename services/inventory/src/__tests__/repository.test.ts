import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InventoryRepository } from '../repository';
import type { DatabaseClient } from '@blinkut/database';
import type { AppLogger } from '@blinkut/logger';

describe('InventoryRepository', () => {
  let repository: InventoryRepository;
  let mockDb: DatabaseClient;
  let mockLogger: AppLogger;

  beforeEach(() => {
    mockDb = {
      db: {
        transaction: vi.fn(),
        selectFrom: vi.fn(),
        updateTable: vi.fn(),
        insertInto: vi.fn(),
      },
      healthCheck: vi.fn(),
    } as any;

    mockLogger = {
      info: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    } as any;

    repository = new InventoryRepository(mockDb, mockLogger);
  });

  describe('reserveStock', () => {
    it('should successfully reserve stock when available', async () => {
      const mockTransaction = {
        selectFrom: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        forUpdate: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue({
          available_quantity: 100,
          reserved_quantity: 0,
          version: 1,
        }),
        updateTable: vi.fn().mockReturnThis(),
        set: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue([{
          version: 2,
        }]),
        insertInto: vi.fn().mockReturnThis(),
        values: vi.fn().mockReturnThis(),
      };

      (mockDb.db.transaction as any).mockImplementation((cb: any) => 
        cb(mockTransaction)
      );

      const result = await repository.reserveStock({
        storeId: 'store_001',
        productId: 'prod_001',
        quantity: 10,
        userId: 'user_001',
        ttlSeconds: 600,
        correlationId: 'test-123',
      });

      expect(result).toBeTruthy();
      expect(result?.reservationId).toBeTruthy();
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.stringContaining('Stock reserved'),
        expect.any(Object)
      );
    });

    it('should return null when stock is insufficient', async () => {
      const mockTransaction = {
        selectFrom: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        forUpdate: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue({
          available_quantity: 5,
          reserved_quantity: 0,
          version: 1,
        }),
      };

      (mockDb.db.transaction as any).mockImplementation((cb: any) => 
        cb(mockTransaction)
      );

      const result = await repository.reserveStock({
        storeId: 'store_001',
        productId: 'prod_001',
        quantity: 10,
        userId: 'user_001',
        ttlSeconds: 600,
        correlationId: 'test-123',
      });

      expect(result).toBeNull();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Insufficient stock'),
        expect.any(Object)
      );
    });

    it('should handle errors gracefully', async () => {
      (mockDb.db.transaction as any).mockRejectedValue(
        new Error('Database error')
      );

      await expect(
        repository.reserveStock({
          storeId: 'store_001',
          productId: 'prod_001',
          quantity: 10,
          userId: 'user_001',
          ttlSeconds: 600,
          correlationId: 'test-123',
        })
      ).rejects.toThrow('Database error');

      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('confirmReservation', () => {
    it('should successfully confirm reservation', async () => {
      const mockTransaction = {
        updateTable: vi.fn().mockReturnThis(),
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue({
          store_id: 'store_001',
          product_id: 'prod_001',
          quantity: 10,
        }),
        insertInto: vi.fn().mockReturnThis(),
        values: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(undefined),
      };

      (mockDb.db.transaction as any).mockImplementation((cb: any) => 
        cb(mockTransaction)
      );

      const result = await repository.confirmReservation(
        'res_001',
        'order_001',
        'test-123'
      );

      expect(result).toBe(true);
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.stringContaining('Reservation confirmed'),
        expect.any(Object)
      );
    });

    it('should return false when reservation not found', async () => {
      const mockTransaction = {
        updateTable: vi.fn().mockReturnThis(),
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(null),
      };

      (mockDb.db.transaction as any).mockImplementation((cb: any) => 
        cb(mockTransaction)
      );

      const result = await repository.confirmReservation(
        'res_001',
        'order_001',
        'test-123'
      );

      expect(result).toBe(false);
    });
  });

  describe('releaseReservation', () => {
    it('should successfully release reservation', async () => {
      const mockTransaction = {
        updateTable: vi.fn().mockReturnThis(),
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        returning: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValueOnce({
          store_id: 'store_001',
          product_id: 'prod_001',
          quantity: 10,
        }).mockResolvedValueOnce({
          version: 2,
        }),
        select: vi.fn().mockReturnThis(),
        insertInto: vi.fn().mockReturnThis(),
        values: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(undefined),
      };

      (mockDb.db.transaction as any).mockImplementation((cb: any) => 
        cb(mockTransaction)
      );

      const result = await repository.releaseReservation(
        'res_001',
        'manual',
        'test-123'
      );

      expect(result.status).toBe(true);
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.stringContaining('Reservation released'),
        expect.any(Object)
      );
    });
  });

  describe('getStockLevel', () => {
    it('should return available quantity', async () => {
      const mockQuery = {
        selectFrom: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue({
          available_quantity: 100,
        }),
      };

      (mockDb.db.selectFrom as any).mockReturnValue(mockQuery);

      const result = await repository.getStockLevel('store_001', 'prod_001');

      expect(result).toBe(100);
    });

    it('should return null when product not found', async () => {
      const mockQuery = {
        selectFrom: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        executeTakeFirst: vi.fn().mockResolvedValue(null),
      };

      (mockDb.db.selectFrom as any).mockReturnValue(mockQuery);

      const result = await repository.getStockLevel('store_001', 'prod_001');

      expect(result).toBeNull();
    });
  });
});
