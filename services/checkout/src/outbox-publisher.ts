import { DatabaseClient } from '@blinkut/database';
import { KafkaClient } from '@blinkut/kafka-client';
import { AppLogger } from '@blinkut/logger';

/**
 * Outbox pattern publisher for checkout service
 * Publishes order events to Kafka
 */
export class OutboxPublisher {
  private intervalId?: NodeJS.Timeout;
  private isRunning = false;

  constructor(
    private db: DatabaseClient,
    private kafka: KafkaClient,
    private logger: AppLogger,
    private pollIntervalMs: number = 1000,
  ) {}

  async start(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn('Outbox publisher already running');
      return;
    }

    this.isRunning = true;
    this.logger.info('Starting outbox publisher', {
      pollIntervalMs: this.pollIntervalMs,
    });

    this.intervalId = setInterval(() => {
      this.publishPendingEvents().catch((error) => {
        this.logger.error('Error in outbox publisher', error as Error);
      });
    }, this.pollIntervalMs);
  }

  async stop(): Promise<void> {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = undefined;
    }
    this.isRunning = false;
    this.logger.info('Outbox publisher stopped');
  }

  private async publishPendingEvents(): Promise<void> {
    try {
      const events = await this.db.db
        .selectFrom('outbox')
        .selectAll()
        .where('published_at', 'is', null)
        .orderBy('created_at', 'asc')
        .limit(100)
        .execute();

      if (events.length === 0) {
        return;
      }

      this.logger.debug('Publishing events from outbox', {
        count: events.length,
      });

      for (const event of events) {
        try {
          const partitionKey = event.aggregate_id;

          const envelope = {
            event_id: event.event_id,
            event_type: event.event_type,
            timestamp: event.created_at.toISOString(),
            correlation_id: event.correlation_id || undefined,
            version: '1',
            payload: event.payload,
          };

          await this.kafka.publish(event.event_type, envelope, partitionKey);

          await this.db.db
            .updateTable('outbox')
            .set({ published_at: new Date() })
            .where('id', '=', event.id!)
            .execute();

          this.logger.debug('Event published', {
            eventId: event.event_id,
            eventType: event.event_type,
          });
        } catch (error) {
          this.logger.error('Failed to publish event', error as Error, {
            eventId: event.event_id,
            eventType: event.event_type,
          });
        }
      }
    } catch (error) {
      this.logger.error('Failed to fetch events from outbox', error as Error);
    }
  }
}
