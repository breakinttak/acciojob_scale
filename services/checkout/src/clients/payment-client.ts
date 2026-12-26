import { AppLogger } from '@blinkut/logger';

export interface PaymentIntentRequest {
  amount: number;
  currency?: string;
  metadata?: Record<string, string>;
}

export interface PaymentIntentResponse {
  id: string;
  object: 'payment_intent';
  amount: number;
  currency: string;
  status: string;
  client_secret: string;
  metadata: Record<string, string>;
}

export interface PaymentConfirmRequest {
  payment_method?: string;
  return_url?: string;
}

/**
 * Stripe-compatible payment client
 * Communicates with payment service (Stripe or mock)
 */
export class PaymentClient {
  constructor(
    private baseUrl: string,
    private apiKey: string,
    private logger: AppLogger,
  ) {}

  /**
   * Create a payment intent
   */
  async createPaymentIntent(
    request: PaymentIntentRequest,
  ): Promise<PaymentIntentResponse> {
    try {
      this.logger.debug('Creating payment intent', {
        amount: request.amount,
        currency: request.currency,
      });

      const response = await fetch(`${this.baseUrl}/v1/payment_intents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          amount: request.amount,
          currency: request.currency || 'usd',
          metadata: request.metadata || {},
          automatic_payment_methods: {
            enabled: true,
          },
        }),
      });

      if (!response.ok) {
        const error: any = await response.json();
        throw new Error(error.error?.message || 'Failed to create payment intent');
      }

      const paymentIntent = await response.json() as PaymentIntentResponse;

      this.logger.info('Payment intent created', {
        paymentIntentId: paymentIntent.id,
        amount: paymentIntent.amount,
        status: paymentIntent.status,
      });

      return paymentIntent;
    } catch (error) {
      this.logger.error('Failed to create payment intent', error as Error, {
        amount: request.amount,
      });
      throw error;
    }
  }

  /**
   * Confirm a payment intent
   */
  async confirmPaymentIntent(
    paymentIntentId: string,
    request: PaymentConfirmRequest = {},
  ): Promise<PaymentIntentResponse> {
    try {
      this.logger.debug('Confirming payment intent', {
        paymentIntentId,
      });

      const response = await fetch(
        `${this.baseUrl}/v1/payment_intents/${paymentIntentId}/confirm`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(request),
        },
      );

      if (!response.ok) {
        const error: any = await response.json();
        throw new Error(error.error?.message || 'Failed to confirm payment intent');
      }

      const paymentIntent = await response.json() as PaymentIntentResponse;

      this.logger.info('Payment intent confirmed', {
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status,
      });

      return paymentIntent;
    } catch (error) {
      this.logger.error('Failed to confirm payment intent', error as Error, {
        paymentIntentId,
      });
      throw error;
    }
  }

  /**
   * Retrieve a payment intent
   */
  async getPaymentIntent(paymentIntentId: string): Promise<PaymentIntentResponse> {
    try {
      const response = await fetch(
        `${this.baseUrl}/v1/payment_intents/${paymentIntentId}`,
        {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${this.apiKey}`,
          },
        },
      );

      if (!response.ok) {
        const error: any = await response.json();
        throw new Error(error.error?.message || 'Failed to retrieve payment intent');
      }

      return await response.json() as PaymentIntentResponse;
    } catch (error) {
      this.logger.error('Failed to retrieve payment intent', error as Error, {
        paymentIntentId,
      });
      throw error;
    }
  }

  /**
   * Cancel a payment intent
   */
  async cancelPaymentIntent(paymentIntentId: string): Promise<PaymentIntentResponse> {
    try {
      this.logger.debug('Canceling payment intent', {
        paymentIntentId,
      });

      const response = await fetch(
        `${this.baseUrl}/v1/payment_intents/${paymentIntentId}/cancel`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`,
          },
        },
      );

      if (!response.ok) {
        const error: any = await response.json();
        throw new Error(error.error?.message || 'Failed to cancel payment intent');
      }

      const paymentIntent = await response.json() as PaymentIntentResponse;

      this.logger.info('Payment intent canceled', {
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status,
      });

      return paymentIntent;
    } catch (error) {
      this.logger.error('Failed to cancel payment intent', error as Error, {
        paymentIntentId,
      });
      throw error;
    }
  }
}
