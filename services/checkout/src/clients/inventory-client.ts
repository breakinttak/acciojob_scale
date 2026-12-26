import axios, { AxiosInstance } from 'axios';
import { AppLogger } from '@blinkut/logger';

export class InventoryClient {
  private client: AxiosInstance;

  constructor(
    private baseUrl: string,
    private logger: AppLogger,
  ) {
    this.client = axios.create({
      baseURL: baseUrl,
      timeout: 5000,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  /**
   * Confirm reservation in inventory service
   */
  async confirmReservation(reservationId: string, orderId: string, correlationId?: string): Promise<boolean> {
    try {
      const response = await this.client.post('/internal/confirm', {
        reservation_id: reservationId,
        order_id: orderId,
      }, {
        headers: {
          'x-correlation-id': correlationId || crypto.randomUUID(),
        },
      });

      return response.status === 200;
    } catch (error: any) {
      if (error.response?.status === 404) {
        this.logger.warn('Reservation not found', {
          reservationId,
          orderId,
          correlationId,
        });
        return false;
      }

      this.logger.error('Failed to confirm reservation', error, {
        reservationId,
        orderId,
        correlationId,
      });
      throw error;
    }
  }

  /**
   * Release reservation (compensation)
   */
  async releaseReservation(reservationId: string, reason: string, correlationId?: string): Promise<boolean> {
    try {
      const response = await this.client.post('/internal/release', {
        reservation_id: reservationId,
        reason,
      }, {
        headers: {
          'x-correlation-id': correlationId || crypto.randomUUID(),
        },
      });

      return response.status === 200;
    } catch (error: any) {
      if (error.response?.status === 404) {
        this.logger.warn('Reservation not found for release', {
          reservationId,
          reason,
          correlationId,
        });
        return false;
      }

      this.logger.error('Failed to release reservation', error, {
        reservationId,
        reason,
        correlationId,
      });
      throw error;
    }
  }
}
