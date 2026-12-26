import { InventoryRepository } from './repository';
import { AppLogger } from '@blinkut/logger';

/**
 * Background job to expire old reservations
 */
export class ReservationExpiryJob {
  private intervalId?: NodeJS.Timeout;
  private isRunning = false;

  constructor(
    private repository: InventoryRepository,
    private logger: AppLogger,
    private intervalMs: number = 10000, // Run every 10 seconds
  ) {}

  start(): void {
    if (this.isRunning) {
      this.logger.warn('Reservation expiry job already running');
      return;
    }

    this.isRunning = true;
    this.logger.info('Starting reservation expiry job', {
      intervalMs: this.intervalMs,
    });

    this.intervalId = setInterval(() => {
      this.run().catch((error) => {
        this.logger.error('Error in reservation expiry job', error as Error);
      });
    }, this.intervalMs);
  }

  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = undefined;
    }
    this.isRunning = false;
    this.logger.info('Reservation expiry job stopped');
  }

  private async run(): Promise<void> {
    try {
      const expiredCount = await this.repository.expireReservations();
      
      if (expiredCount > 0) {
        this.logger.info('Expired reservations in this run', {
          count: expiredCount,
        });
      }
    } catch (error) {
      this.logger.error('Failed to expire reservations', error as Error);
    }
  }
}
