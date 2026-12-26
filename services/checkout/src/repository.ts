import { DatabaseClient, sql } from '@blinkut/database';
import { AppLogger } from '@blinkut/logger';
import { EventTypes, OrderCreatedPayload, OrderConfirmedPayload, OrderFailedPayload } from '@blinkut/shared-types';

export interface CreateOrderParams {
  userId: string;
  reservationId: string;
  storeId: string;
  productId: string;
  quantity: number;
  totalAmount: number;
  idempotencyKey: string;
  correlationId?: string;
}

export interface Order {
  id: string;
  user_id: string;
  reservation_id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  total_amount: number;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED';
  idempotency_key: string | null;
  payment_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export class CheckoutRepository {
  constructor(
    private db: DatabaseClient,
    private logger: AppLogger,
  ) {}

  /**
   * Check if order already exists for idempotency key
   */
  async findOrderByIdempotencyKey(idempotencyKey: string): Promise<Order | null> {
    try {
      const order = await this.db.db
        .selectFrom('orders')
        .selectAll()
        .where('idempotency_key', '=', idempotencyKey)
        .executeTakeFirst();

      return order || null;
    } catch (error) {
      this.logger.error('Failed to find order by idempotency key', error as Error, {
        idempotencyKey,
      });
      throw error;
    }
  }

  /**
   * Create order (idempotent)
   */
  async createOrder(params: CreateOrderParams): Promise<Order> {
    const { userId, reservationId, storeId, productId, quantity, totalAmount, idempotencyKey, correlationId } = params;

    try {
      return await this.db.db.transaction().execute(async (trx) => {
        // Insert order
        const order = await trx
          .insertInto('orders')
          .values({
            id: sql`uuid_generate_v4()`,
            user_id: userId,
            reservation_id: reservationId,
            store_id: storeId,
            product_id: productId,
            quantity,
            total_amount: totalAmount,
            status: 'PENDING',
            idempotency_key: idempotencyKey,
            payment_id: null,
            created_at: new Date(),
            updated_at: new Date(),
          })
          .returning([
            'id',
            'user_id',
            'reservation_id',
            'store_id',
            'product_id',
            'quantity',
            'total_amount',
            'status',
            'idempotency_key',
            'payment_id',
            'created_at',
            'updated_at',
          ])
          .executeTakeFirstOrThrow();

        // Create saga state
        await trx
          .insertInto('saga_state')
          .values({
            id: sql`uuid_generate_v4()`,
            order_id: order.id,
            current_step: 'PAYMENT_INITIATED',
            status: 'IN_PROGRESS',
            context: JSON.stringify({
              reservation_id: reservationId,
              user_id: userId,
            }),
            created_at: new Date(),
            updated_at: new Date(),
          })
          .execute();

        // Publish order.created event
        const eventPayload: OrderCreatedPayload = {
          order_id: order.id,
          user_id: userId,
          reservation_id: reservationId,
          store_id: storeId,
          product_id: productId,
          quantity,
          total_amount: totalAmount,
          status: 'PENDING',
        };

        await trx
          .insertInto('outbox')
          .values({
            aggregate_type: 'order',
            aggregate_id: order.id,
            event_type: EventTypes.ORDER_CREATED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify(eventPayload),
            correlation_id: correlationId || null,
            created_at: new Date(),
            published_at: null,
          })
          .execute();

        this.logger.info('Order created', {
          orderId: order.id,
          userId,
          reservationId,
          correlationId,
        });

        return order as Order;
      });
    } catch (error) {
      this.logger.error('Failed to create order', error as Error, {
        userId,
        reservationId,
        correlationId,
      });
      throw error;
    }
  }

  /**
   * Confirm order after payment success
   */
  async confirmOrder(orderId: string, paymentId: string, correlationId?: string): Promise<boolean> {
    try {
      return await this.db.db.transaction().execute(async (trx) => {
        // Update order
        const result = await trx
          .updateTable('orders')
          .set({
            status: 'CONFIRMED',
            payment_id: paymentId,
            updated_at: new Date(),
          })
          .where('id', '=', orderId)
          .where('status', '=', 'PENDING')
          .returning(['user_id'])
          .executeTakeFirst();

        if (!result) {
          this.logger.warn('Order not found or already confirmed', {
            orderId,
            paymentId,
            correlationId,
          });
          return false;
        }

        // Update saga state
        await trx
          .updateTable('saga_state')
          .set({
            status: 'COMPLETED',
            current_step: 'COMPLETED',
            updated_at: new Date(),
          })
          .where('order_id', '=', orderId)
          .execute();

        // Publish order.confirmed event
        const eventPayload: OrderConfirmedPayload = {
          order_id: orderId,
          payment_id: paymentId,
          user_id: result.user_id,
        };

        await trx
          .insertInto('outbox')
          .values({
            aggregate_type: 'order',
            aggregate_id: orderId,
            event_type: EventTypes.ORDER_CONFIRMED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify(eventPayload),
            correlation_id: correlationId || null,
            created_at: new Date(),
            published_at: null,
          })
          .execute();

        this.logger.info('Order confirmed', {
          orderId,
          paymentId,
          correlationId,
        });

        return true;
      });
    } catch (error) {
      this.logger.error('Failed to confirm order', error as Error, {
        orderId,
        paymentId,
        correlationId,
      });
      throw error;
    }
  }

  /**
   * Fail order (compensation)
   */
  async failOrder(orderId: string, reason: string, correlationId?: string): Promise<boolean> {
    try {
      return await this.db.db.transaction().execute(async (trx) => {
        // Update order
        const result = await trx
          .updateTable('orders')
          .set({
            status: 'FAILED',
            updated_at: new Date(),
          })
          .where('id', '=', orderId)
          .where('status', '=', 'PENDING')
          .returning(['user_id'])
          .executeTakeFirst();

        if (!result) {
          this.logger.warn('Order not found or already processed', {
            orderId,
            reason,
            correlationId,
          });
          return false;
        }

        // Update saga state
        await trx
          .updateTable('saga_state')
          .set({
            status: 'FAILED',
            current_step: 'FAILED',
            updated_at: new Date(),
          })
          .where('order_id', '=', orderId)
          .execute();

        // Publish order.failed event
        const eventPayload: OrderFailedPayload = {
          order_id: orderId,
          user_id: result.user_id,
          reason: reason as any,
        };

        await trx
          .insertInto('outbox')
          .values({
            aggregate_type: 'order',
            aggregate_id: orderId,
            event_type: EventTypes.ORDER_FAILED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify(eventPayload),
            correlation_id: correlationId || null,
            created_at: new Date(),
            published_at: null,
          })
          .execute();

        this.logger.info('Order failed', {
          orderId,
          reason,
          correlationId,
        });

        return true;
      });
    } catch (error) {
      this.logger.error('Failed to fail order', error as Error, {
        orderId,
        reason,
        correlationId,
      });
      throw error;
    }
  }

  /**
   * Get order by ID
   */
  async getOrder(orderId: string): Promise<Order | null> {
    try {
      const order = await this.db.db
        .selectFrom('orders')
        .selectAll()
        .where('id', '=', orderId)
        .executeTakeFirst();

      return order || null;
    } catch (error) {
      this.logger.error('Failed to get order', error as Error, {
        orderId,
      });
      throw error;
    }
  }

  /**
   * Get reservation details
   */
  async getReservation(reservationId: string): Promise<{
    id: string;
    store_id: string;
    product_id: string;
    quantity: number;
    status: string;
    expires_at: Date;
  } | null> {
    try {
      const reservation = await this.db.db
        .selectFrom('reservations')
        .select(['id', 'store_id', 'product_id', 'quantity', 'status', 'expires_at'])
        .where('id', '=', reservationId)
        .executeTakeFirst();

      return reservation || null;
    } catch (error) {
      this.logger.error('Failed to get reservation', error as Error, {
        reservationId,
      });
      throw error;
    }
  }

  /**
   * Get product price
   */
  async getProductPrice(productId: string): Promise<number | null> {
    try {
      const product = await this.db.db
        .selectFrom('products')
        .select('price')
        .where('id', '=', productId)
        .executeTakeFirst();

      return product?.price || null;
    } catch (error) {
      this.logger.error('Failed to get product price', error as Error, {
        productId,
      });
      return null;
    }
  }

  /**
   * Update order with payment intent ID
   */
  async updateOrderPaymentIntent(orderId: string, paymentIntentId: string): Promise<void> {
    try {
      await this.db.db
        .updateTable('orders')
        .set({
          payment_id: paymentIntentId,
          updated_at: new Date(),
        })
        .where('id', '=', orderId)
        .execute();

      this.logger.debug('Order updated with payment intent', {
        orderId,
        paymentIntentId,
      });
    } catch (error) {
      this.logger.error('Failed to update order with payment intent', error as Error, {
        orderId,
        paymentIntentId,
      });
      throw error;
    }
  }
}
