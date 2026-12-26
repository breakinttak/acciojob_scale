import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import crypto from 'crypto';
import { createLogger } from '@blinkut/logger';

/**
 * Stripe-compatible Payment Mock Service
 * Simulates Stripe Payment Intents API for testing
 */

const PORT = parseInt(process.env.PORT || '3004', 10);
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'whsec_test_mock_secret';

const logger = createLogger({
  serviceName: 'payment-mock',
  level: 'info',
});

// In-memory payment intent storage
const paymentIntents = new Map<string, PaymentIntent>();

interface PaymentIntent {
  id: string;
  object: 'payment_intent';
  amount: number;
  currency: string;
  status: 'requires_payment_method' | 'requires_confirmation' | 'processing' | 'succeeded' | 'canceled';
  metadata: Record<string, string>;
  client_secret: string;
  created: number;
  last_payment_error?: {
    message: string;
    type: string;
  };
}

interface PaymentIntentCreateRequest {
  amount: number;
  currency?: string;
  metadata?: Record<string, string>;
  automatic_payment_methods?: {
    enabled: boolean;
  };
}

interface PaymentIntentConfirmRequest {
  payment_method?: string;
  return_url?: string;
}

const fastify = Fastify({
  logger: false,
  requestIdHeader: 'x-request-id',
});

// CORS
await fastify.register(cors, {
  origin: true,
});

// Health check
fastify.get('/health', async () => ({
  status: 'ok',
  service: 'payment-mock',
  timestamp: new Date().toISOString(),
}));

/**
 * POST /v1/payment_intents
 * Create a payment intent (Stripe compatible)
 */
fastify.post<{
  Body: PaymentIntentCreateRequest;
  Reply: PaymentIntent | { error: { message: string; type: string } };
}>('/v1/payment_intents', async (request, reply) => {
  const { amount, currency = 'usd', metadata = {} } = request.body;

  if (!amount || amount <= 0 || !Number.isInteger(amount) || !Number.isSafeInteger(amount)) {
    return reply.code(400).send({
      error: {
        message: 'Amount must be a positive safe integer',
        type: 'invalid_request_error',
      },
    });
  }

  const id = `pi_${crypto.randomBytes(12).toString('hex')}`;
  const clientSecret = `${id}_secret_${crypto.randomBytes(16).toString('hex')}`;

  const paymentIntent: PaymentIntent = {
    id,
    object: 'payment_intent',
    amount,
    currency,
    status: 'requires_payment_method',
    metadata,
    client_secret: clientSecret,
    created: Math.floor(Date.now() / 1000),
  };

  paymentIntents.set(id, paymentIntent);

  logger.info('Payment intent created', {
    paymentIntentId: id,
    amount,
    currency,
    metadata,
  });

  return reply.code(200).send(paymentIntent);
});

/**
 * GET /v1/payment_intents/:id
 * Retrieve a payment intent
 */
fastify.get<{
  Params: { id: string };
  Reply: PaymentIntent | { error: { message: string; type: string } };
}>('/v1/payment_intents/:id', async (request, reply) => {
  const { id } = request.params;

  const paymentIntent = paymentIntents.get(id);

  if (!paymentIntent) {
    return reply.code(404).send({
      error: {
        message: `No such payment_intent: '${id}'`,
        type: 'invalid_request_error',
      },
    });
  }

  return reply.code(200).send(paymentIntent);
});

/**
 * POST /v1/payment_intents/:id/confirm
 * Confirm a payment intent (simulate payment)
 */
fastify.post<{
  Params: { id: string };
  Body: PaymentIntentConfirmRequest;
  Reply: PaymentIntent | { error: { message: string; type: string } };
}>('/v1/payment_intents/:id/confirm', async (request, reply) => {
  const { id } = request.params;

  const paymentIntent = paymentIntents.get(id);

  if (!paymentIntent) {
    return reply.code(404).send({
      error: {
        message: `No such payment_intent: '${id}'`,
        type: 'invalid_request_error',
      },
    });
  }

  // Reject if already processing, succeeded, or canceled
  if (['processing', 'succeeded', 'canceled'].includes(paymentIntent.status)) {
    return reply.code(400).send({
      error: {
        message: `Cannot confirm payment intent in ${paymentIntent.status} state`,
        type: 'invalid_request_error',
      },
    });
  }

  // Simulate payment processing
  paymentIntent.status = 'processing';
  const processingTimestamp = Date.now();
  paymentIntents.set(id, paymentIntent);

  // Simulate async payment completion (succeed after 1 second)
  setTimeout(async () => {
    // Check if still processing (not canceled)
    const current = paymentIntents.get(id);
    if (!current || current.status !== 'processing') {
      logger.info('Payment completion skipped', { 
        paymentIntentId: id,
        currentStatus: current?.status 
      });
      return;
    }

    // 10% chance of failure for testing
    const shouldFail = Math.random() < 0.1;

    if (shouldFail) {
      current.status = 'requires_payment_method';
      current.last_payment_error = {
        message: 'Your card was declined',
        type: 'card_error',
      };
      logger.warn('Payment failed', { paymentIntentId: id });
    } else {
      current.status = 'succeeded';
      logger.info('Payment succeeded', { paymentIntentId: id });
    }

    paymentIntents.set(id, current);

    // Send webhook event
    await sendWebhook(current);
  }, 1000);

  return reply.code(200).send(paymentIntent);
});

/**
 * POST /v1/payment_intents/:id/cancel
 * Cancel a payment intent
 */
fastify.post<{
  Params: { id: string };
  Reply: PaymentIntent | { error: { message: string; type: string } };
}>('/v1/payment_intents/:id/cancel', async (request, reply) => {
  const { id } = request.params;

  const paymentIntent = paymentIntents.get(id);

  if (!paymentIntent) {
    return reply.code(404).send({
      error: {
        message: `No such payment_intent: '${id}'`,
        type: 'invalid_request_error',
      },
    });
  }

  if (paymentIntent.status === 'succeeded') {
    return reply.code(400).send({
      error: {
        message: 'You cannot cancel this PaymentIntent because it has a status of succeeded',
        type: 'invalid_request_error',
      },
    });
  }

  if (paymentIntent.status === 'canceled') {
    return reply.code(400).send({
      error: {
        message: 'You cannot cancel this PaymentIntent because it is already canceled',
        type: 'invalid_request_error',
      },
    });
  }

  paymentIntent.status = 'canceled';
  paymentIntents.set(id, paymentIntent);

  logger.info('Payment intent canceled', { paymentIntentId: id });

  return reply.code(200).send(paymentIntent);
});

/**
 * Send webhook to callback URL (matches checkout service format)
 */
async function sendWebhook(paymentIntent: PaymentIntent): Promise<void> {
  const webhookUrl = process.env.WEBHOOK_URL || 'http://localhost:3003/api/payments/webhook';

  // Use checkout service's expected format
  const payload = {
    payment_id: paymentIntent.id,
    order_id: paymentIntent.metadata?.order_id,
    status: paymentIntent.status === 'succeeded' ? 'completed' : 'failed',
    amount: paymentIntent.amount,
    currency: paymentIntent.currency,
  };

  // Generate signature (checkout expects x-signature header)
  const timestamp = Math.floor(Date.now() / 1000);
  const signaturePayload = `${timestamp}.${JSON.stringify(payload)}`;
  const signature = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(signaturePayload)
    .digest('hex');

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-signature': `t=${timestamp},v1=${signature}`,
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      logger.info('Webhook sent successfully', {
        paymentId: payload.payment_id,
        orderId: payload.order_id,
        status: payload.status,
      });
    } else {
      logger.error('Webhook failed', new Error(`HTTP ${response.status}`), {
        paymentId: payload.payment_id,
        status: response.status,
      });
    }
  } catch (error) {
    logger.error('Failed to send webhook', error as Error, {
      paymentId: payload.payment_id,
      webhookUrl,
    });
  }
}

// Start server
try {
  await fastify.listen({ port: PORT, host: '0.0.0.0' });
  logger.info('Payment Mock service started', {
    port: PORT,
    webhookUrl: process.env.WEBHOOK_URL || 'http://localhost:3003/webhooks/stripe',
  });
} catch (error) {
  logger.error('Failed to start server', error as Error);
  process.exit(1);
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  await fastify.close();
  process.exit(0);
});
