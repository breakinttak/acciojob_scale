import axios, { AxiosInstance } from 'axios';
import { AppLogger } from '@blinkut/logger';

export class PaymentClient {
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
   * Initiate payment
   */
  async initiatePayment(params: {
    orderId: string;
    amount: number;
    userId: string;
    correlationId?: string;
  }): Promise<{ payment_id: string }> {
    const { orderId, amount, userId, correlationId } = params;

    try {
      const response = await this.client.post('/payments/initiate', {
        order_id: orderId,
        amount,
        user_id: userId,
      }, {
        headers: {
          'x-correlation-id': correlationId || crypto.randomUUID(),
        },
      });

      this.logger.info('Payment initiated', {
        orderId,
        paymentId: response.data.payment_id,
        amount,
        correlationId,
      });

      return response.data;
    } catch (error) {
      this.logger.error('Failed to initiate payment', error as Error, {
        orderId,
        amount,
        correlationId,
      });
      throw error;
    }
  }
}
