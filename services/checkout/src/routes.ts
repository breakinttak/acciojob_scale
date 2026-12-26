import { FastifyInstance } from 'fastify';
import { CheckoutRepository } from './repository';
import { PaymentClient } from './clients/payment-client';
import { InventoryClient } from './clients/inventory-client';
import { WebhookVerifier } from './webhook';
import { AppLogger } from '@blinkut/logger';
import { DatabaseClient } from '@blinkut/database';
import { CheckoutRequest, CheckoutResponse, OrderResponse, PaymentWebhookPayload, ErrorResponse } from '@blinkut/shared-types';
import { extractUserId } from './auth';

export function registerRoutes(
  fastify: FastifyInstance,
  repository: CheckoutRepository,
  paymentClient: PaymentClient,
  inventoryClient: InventoryClient,
  webhookVerifier: WebhookVerifier,
  db: DatabaseClient,
  logger: AppLogger,
) {
  // Health check
  fastify.get('/health', async () => {
    const dbHealthy = await db.healthCheck();
    return {
      status: dbHealthy ? 'ok' : 'degraded',
      service: 'checkout',
      timestamp: new Date().toISOString(),
    };
  });

  // Checkout (create order and initiate payment)
  fastify.post<{
    Body: CheckoutRequest;
    Reply: CheckoutResponse | ErrorResponse;
  }>('/api/checkout', async (request, reply) => {
    const { reservation_id } = request.body;
    const idempotencyKey = (request.headers['idempotency-key'] as string);
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();
    const userId = extractUserId(request, logger, true);

    // Validate user ID
    if (!userId) {
      return reply.code(401).send({
        error: 'Authentication required. Provide x-user-id header or Authorization token',
      });
    }

    // Validate idempotency key
    if (!idempotencyKey) {
      return reply.code(400).send({
        error: 'Idempotency-Key header required',
      });
    }

    if (!reservation_id) {
      return reply.code(400).send({
        error: 'reservation_id required',
      });
    }

    logger.info('Checkout request received', {
      reservationId: reservation_id,
      userId,
      idempotencyKey,
      correlationId,
    });

    try {
      // Step 1: Check idempotency - return existing order if already processed
      const existingOrder = await repository.findOrderByIdempotencyKey(idempotencyKey);
      if (existingOrder) {
        logger.info('Idempotent request - returning existing order', {
          orderId: existingOrder.id,
          idempotencyKey,
          correlationId,
        });
        
        return reply.code(200).send({
          order_id: existingOrder.id,
          status: existingOrder.status as any,
        });
      }

      // Step 2: Verify reservation exists and is active
      const reservation = await repository.getReservation(reservation_id);
      if (!reservation) {
        return reply.code(404).send({
          error: 'Reservation not found',
        });
      }

      if (reservation.status !== 'ACTIVE') {
        return reply.code(400).send({
          error: `Reservation is ${reservation.status}`,
        });
      }

      if (reservation.expires_at < new Date()) {
        return reply.code(400).send({
          error: 'Reservation expired',
        });
      }

      // Step 3: Get product price
      const price = await repository.getProductPrice(reservation.product_id);
      if (!price) {
        return reply.code(500).send({
          error: 'Product price not found',
        });
      }

      const totalAmount = price * reservation.quantity;

      // Step 4: Create order (PENDING state)
      const order = await repository.createOrder({
        userId,
        reservationId: reservation_id,
        storeId: reservation.store_id,
        productId: reservation.product_id,
        quantity: reservation.quantity,
        totalAmount,
        idempotencyKey,
        correlationId,
      });

      // Step 5: Create payment intent (Stripe compatible)
      const paymentIntent = await paymentClient.createPaymentIntent({
        amount: Math.round(totalAmount * 100), // Convert to cents
        currency: 'usd',
        metadata: {
          order_id: order.id,
          user_id: userId,
          reservation_id: reservation_id,
        },
      });

      // Update order with payment intent ID
      await repository.updateOrderPaymentIntent(order.id, paymentIntent.id);

      // Step 6: Confirm payment intent (auto-confirm for mock)
      await paymentClient.confirmPaymentIntent(paymentIntent.id);

      // Note: Payment completion is handled by webhook

      // Step 7: Return order with client_secret for frontend
      logger.info('Order created, payment initiated', {
        orderId: order.id,
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status,
        correlationId,
      });

      return reply.code(200).send({
        order_id: order.id,
        status: 'PENDING',
        payment_intent_id: paymentIntent.id,
        client_secret: paymentIntent.client_secret,
      });
    } catch (error) {
      logger.error('Checkout failed', error as Error, {
        reservationId: reservation_id,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Get order status
  fastify.get<{
    Params: { id: string };
    Reply: OrderResponse | ErrorResponse;
  }>('/api/orders/:id', async (request, reply) => {
    const { id } = request.params;
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();

    try {
      const order = await repository.getOrder(id);
      
      if (!order) {
        return reply.code(404).send({
          error: 'Order not found',
        });
      }

      const orderResponse: OrderResponse = {
        id: order.id,
        user_id: order.user_id,
        reservation_id: order.reservation_id,
        store_id: order.store_id,
        product_id: order.product_id,
        quantity: order.quantity,
        total_amount: order.total_amount,
        status: order.status as any,
        payment_id: order.payment_id,
        created_at: order.created_at.toISOString(),
        updated_at: order.updated_at.toISOString(),
      };

      return reply.code(200).send(orderResponse);
    } catch (error) {
      logger.error('Failed to get order', error as Error, {
        orderId: id,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Payment webhook
  fastify.post<{
    Body: PaymentWebhookPayload;
  }>('/api/payments/webhook', {
    // Disable body parsing to get raw body for signature verification
    config: {
      rawBody: true,
    },
  }, async (request, reply) => {
    const signature = request.headers['x-signature'] as string;
    const rawBody = (request as any).rawBody?.toString() || JSON.stringify(request.body);
    const correlationId = (request.headers['x-correlation-id'] as string) || crypto.randomUUID();

    logger.info('Payment webhook received', {
      signature: signature?.substring(0, 20) + '...',
      correlationId,
    });

    // Verify signature
    if (!signature || !webhookVerifier.verify(rawBody, signature)) {
      logger.warn('Invalid webhook signature', { correlationId });
      return reply.code(401).send({
        error: 'Invalid signature',
      });
    }

    const payload = request.body;
    const { payment_id, order_id, status, error: errorMsg } = payload;

    logger.info('Processing payment webhook', {
      paymentId: payment_id,
      orderId: order_id,
      status,
      correlationId,
    });

    try {
      if (status === 'succeeded') {
        // Payment succeeded - confirm order and reservation
        const order = await repository.getOrder(order_id);
        if (!order) {
          logger.error('Order not found in webhook', { orderId: order_id, correlationId });
          return reply.code(404).send({ error: 'Order not found' });
        }

        // Confirm reservation in inventory
        const confirmed = await inventoryClient.confirmReservation(
          order.reservation_id,
          order_id,
          correlationId
        );

        if (!confirmed) {
          logger.error('Failed to confirm reservation', {
            orderId: order_id,
            reservationId: order.reservation_id,
            correlationId,
          });
          // Compensation needed - but payment already succeeded
          // This is a critical edge case - would need manual intervention
          // For now, still mark order as confirmed
        }

        // Confirm order
        await repository.confirmOrder(order_id, payment_id, correlationId);

        logger.info('Order confirmed after payment', {
          orderId: order_id,
          paymentId: payment_id,
          correlationId,
        });

      } else if (status === 'failed') {
        // Payment failed - compensate (release reservation)
        const order = await repository.getOrder(order_id);
        if (!order) {
          logger.error('Order not found in webhook', { orderId: order_id, correlationId });
          return reply.code(404).send({ error: 'Order not found' });
        }

        // Release reservation
        await inventoryClient.releaseReservation(
          order.reservation_id,
          'payment_failed',
          correlationId
        );

        // Fail order
        await repository.failOrder(order_id, 'payment_failed', correlationId);

        logger.info('Order failed after payment failure', {
          orderId: order_id,
          paymentId: payment_id,
          error: errorMsg,
          correlationId,
        });
      }

      return reply.code(200).send({ success: true });
    } catch (error) {
      logger.error('Failed to process webhook', error as Error, {
        paymentId: payment_id,
        orderId: order_id,
        correlationId,
      });
      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });
}
