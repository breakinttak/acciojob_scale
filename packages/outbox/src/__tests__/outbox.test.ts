import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { OutboxPublisher } from '../index';
import type { DatabaseClient } from '@blinkut/database';
import type { KafkaClient } from '@blinkut/kafka-client';
import type { AppLogger } from '@blinkut/logger';

describe('OutboxPublisher', () => {
  let publisher: OutboxPublisher;
  let mockDb: DatabaseClient;
  let mockKafka: KafkaClient;
  let mockLogger: AppLogger;

  beforeEach(() => {
    mockDb = {
      db: {
        selectFrom: vi.fn(),
        updateTable: vi.fn(),
      },
    } as any;

    mockKafka = {
      publish: vi.fn(),
    } as any;

    mockLogger = {
      info: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    } as any;

    publisher = new OutboxPublisher(mockDb, mockKafka, mockLogger, 100);
  });

  afterEach(() => {
    vi.clearAllTimers();
  });

  describe('start', () => {
    it('should start polling for events', async () => {
      await publisher.start();

      expect(mockLogger.info).toHaveBeenCalledWith(
        'Starting outbox publisher',
        expect.any(Object)
      );
    });

    it('should not start if already running', async () => {
      await publisher.start();
      await publisher.start();

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Outbox publisher already running'
      );
    });
  });

  describe('stop', () => {
    it('should stop polling', async () => {
      await publisher.start();
      await publisher.stop();

      expect(mockLogger.info).toHaveBeenCalledWith(
        'Outbox publisher stopped'
      );
    });
  });

  describe('publishPendingEvents', () => {
    it('should publish unpublished events', async () => {
      const mockEvents = [
        {
          id: 1,
          event_id: 'evt_001',
          event_type: 'inventory.reserved',
          aggregate_id: 'store_001:prod_001',
          payload: { test: 'data' },
          created_at: new Date(),
          correlation_id: 'test-123',
        },
      ];

      const mockSelectQuery = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(mockEvents),
      };

      const mockUpdateQuery = {
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(undefined),
      };

      (mockDb.db.selectFrom as any).mockReturnValue(mockSelectQuery);
      (mockDb.db.updateTable as any).mockReturnValue(mockUpdateQuery);
      (mockKafka.publish as any).mockResolvedValue(undefined);

      await publisher.start();
      
      // Wait for the first poll
      await new Promise(resolve => setTimeout(resolve, 150));

      expect(mockKafka.publish).toHaveBeenCalledWith(
        'inventory',
        expect.any(Object),
        'store_001:prod_001'
      );

      await publisher.stop();
    });

    it('should handle no pending events', async () => {
      const mockSelectQuery = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue([]),
      };

      (mockDb.db.selectFrom as any).mockReturnValue(mockSelectQuery);

      await publisher.start();
      await new Promise(resolve => setTimeout(resolve, 150));

      expect(mockKafka.publish).not.toHaveBeenCalled();

      await publisher.stop();
    });

    it('should continue on individual event failure', async () => {
      const mockEvents = [
        {
          id: 1,
          event_id: 'evt_001',
          event_type: 'inventory.reserved',
          aggregate_id: 'store_001:prod_001',
          payload: { test: 'data' },
          created_at: new Date(),
          correlation_id: 'test-123',
        },
        {
          id: 2,
          event_id: 'evt_002',
          event_type: 'inventory.confirmed',
          aggregate_id: 'store_001:prod_002',
          payload: { test: 'data2' },
          created_at: new Date(),
          correlation_id: 'test-456',
        },
      ];

      const mockSelectQuery = {
        selectAll: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(mockEvents),
      };

      const mockUpdateQuery = {
        set: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue(undefined),
      };

      (mockDb.db.selectFrom as any).mockReturnValue(mockSelectQuery);
      (mockDb.db.updateTable as any).mockReturnValue(mockUpdateQuery);
      
      // First event fails, second succeeds
      (mockKafka.publish as any)
        .mockRejectedValueOnce(new Error('Kafka error'))
        .mockResolvedValueOnce(undefined);

      await publisher.start();
      await new Promise(resolve => setTimeout(resolve, 150));

      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to publish event',
        expect.any(Error),
        expect.any(Object)
      );

      await publisher.stop();
    });
  });
});
