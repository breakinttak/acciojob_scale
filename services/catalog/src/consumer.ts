import { KafkaClient, EventEnvelope } from '@blinkut/kafka-client';
import { AppLogger } from '@blinkut/logger';
import { EventTypes, InventoryStockUpdatedPayload } from '@blinkut/shared-types';
import { CatalogCache } from './cache';
import { CatalogRepository } from './repository';

/**
 * Kafka consumer for inventory events
 * Updates the read model (cache) when inventory changes
 */
export class InventoryEventsConsumer {
  private readonly CONSUMER_NAME = 'catalog-consumer';

  constructor(
    private kafka: KafkaClient,
    private cache: CatalogCache,
    private repository: CatalogRepository,
    private logger: AppLogger,
  ) {}

  async start(): Promise<void> {
    const topics = [
      EventTypes.INVENTORY_RESERVED,
      EventTypes.INVENTORY_CONFIRMED,
      EventTypes.INVENTORY_RELEASED,
      EventTypes.INVENTORY_STOCK_UPDATED,
    ];

    this.logger.info('Starting inventory events consumer', { topics });

    await this.kafka.subscribe(
      'catalog-consumer-group',
      topics,
      this.handleEvent.bind(this)
    );
  }

  private async handleEvent(
    event: EventEnvelope,
    partition: number,
    offset: string
  ): Promise<void> {
    const { event_id, event_type, payload, correlation_id } = event;

    this.logger.debug('Received inventory event', {
      eventId: event_id,
      eventType: event_type,
      correlationId: correlation_id,
      partition,
      offset,
    });

    try {
      // Check if already processed (idempotency)
      const alreadyProcessed = await this.repository.isEventProcessed(
        event_id,
        this.CONSUMER_NAME
      );

      if (alreadyProcessed) {
        this.logger.debug('Event already processed, skipping', {
          eventId: event_id,
          eventType: event_type,
        });
        return;
      }

      // Handle different event types
      switch (event_type) {
        case EventTypes.INVENTORY_STOCK_UPDATED:
          await this.handleStockUpdated(payload as InventoryStockUpdatedPayload, correlation_id);
          break;

        case EventTypes.INVENTORY_RESERVED:
        case EventTypes.INVENTORY_CONFIRMED:
        case EventTypes.INVENTORY_RELEASED:
          // For these events, we just log and wait for STOCK_UPDATED
          // which should follow shortly after
          this.logger.debug('Inventory event received, stock update will follow', {
            eventType: event_type,
            correlationId: correlation_id,
          });
          break;

        default:
          this.logger.warn('Unknown event type', { eventType: event_type });
      }

      // Mark event as processed
      await this.repository.markEventProcessed(event_id, this.CONSUMER_NAME);

      this.logger.debug('Event processed successfully', {
        eventId: event_id,
        eventType: event_type,
      });
    } catch (error) {
      this.logger.error('Failed to process event', error as Error, {
        eventId: event_id,
        eventType: event_type,
        correlationId: correlation_id,
      });
      // Don't throw - let Kafka consumer continue
      // In production, this would go to a dead letter queue
    }
  }

  private async handleStockUpdated(
    payload: InventoryStockUpdatedPayload,
    correlationId?: string
  ): Promise<void> {
    const { store_id, product_id, available_quantity, reserved_quantity } = payload;

    this.logger.info('Updating stock in cache', {
      storeId: store_id,
      productId: product_id,
      availableQuantity: available_quantity,
      reservedQuantity: reserved_quantity,
      correlationId,
    });

    // Update cache with new stock levels
    await this.cache.updateStock(
      store_id,
      product_id,
      available_quantity,
      reserved_quantity
    );

    // Also invalidate the full product list cache to force refresh
    // This ensures consistency when someone queries the full list
    await this.cache.invalidate(store_id);

    this.logger.debug('Cache updated for stock change', {
      storeId: store_id,
      productId: product_id,
    });
  }
}
