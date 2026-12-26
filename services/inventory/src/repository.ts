import { DatabaseClient, sql } from "@blinkut/database";
import { AppLogger } from "@blinkut/logger";
import {
  EventTypes,
  InventoryReservedPayload,
  InventoryStockUpdatedPayload,
  Reservation,
} from "@blinkut/shared-types";

export interface ReserveStockParams {
  storeId: string;
  productId: string;
  quantity: number;
  userId?: string;
  ttlSeconds: number;
  correlationId?: string;
}

export interface ReserveStockResult {
  reservationId: string;
  expiresAt: Date;
}

export class InventoryRepository {
  constructor(
    private db: DatabaseClient,
    private logger: AppLogger,
  ) {}

  /**
   * THE CRITICAL FUNCTION: Atomic stock reservation with PostgreSQL CHECK constraint
   * This is the ONLY function that can grant stock (zero-oversell rule)
   */
  async reserveStock(
    params: ReserveStockParams,
  ): Promise<ReserveStockResult | null> {
    const { storeId, productId, quantity, userId, ttlSeconds, correlationId } =
      params;

    try {
      return await this.db.db.transaction().execute(async (trx) => {
        // Step 1: Atomic UPDATE with CHECK constraint
        // This is where overselling is prevented at the database level
        const inventoryResult = await trx
          .updateTable("inventory")
          .set({
            available_quantity: sql`available_quantity - ${quantity}`,
            reserved_quantity: sql`reserved_quantity + ${quantity}`,
            version: sql`version + 1`,
            updated_at: new Date(),
          })
          .where("store_id", "=", storeId)
          .where("product_id", "=", productId)
          .where("available_quantity", ">=", quantity) // Critical: only update if stock available
          .returning(["available_quantity", "reserved_quantity"])
          .executeTakeFirst();

        // If no row updated, stock insufficient (sold out)
        if (!inventoryResult) {
          this.logger.info(
            "Stock reservation failed - insufficient inventory",
            {
              storeId,
              productId,
              quantity,
              correlationId,
            },
          );
          return null;
        }

        // Step 2: Create reservation record
        const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

        const reservation = await trx
          .insertInto("reservations")
          .values({
            id: sql`uuid_generate_v4()`,
            store_id: storeId,
            product_id: productId,
            quantity,
            user_id: userId || null,
            status: "ACTIVE",
            expires_at: expiresAt,
            created_at: new Date(),
            updated_at: new Date(),
          })
          .returning(["id", "expires_at"])
          .executeTakeFirstOrThrow();

        // Step 3: Insert into outbox (event publishing)
        const eventPayload: InventoryReservedPayload = {
          reservation_id: reservation.id,
          store_id: storeId,
          product_id: productId,
          quantity,
          expires_at: reservation.expires_at.toISOString(),
          user_id: userId,
        };

        await trx
          .insertInto("outbox")
          .values({
            aggregate_type: "inventory",
            aggregate_id: `${storeId}:${productId}`,
            event_type: EventTypes.INVENTORY_RESERVED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify(eventPayload),
            correlation_id: correlationId || null,
            created_at: new Date(),
            published_at: null,
          })
          .execute();

        // Also publish stock update event
        const stockUpdatePayload: InventoryStockUpdatedPayload = {
          store_id: storeId,
          product_id: productId,
          available_quantity: inventoryResult.available_quantity,
          reserved_quantity: inventoryResult.reserved_quantity,
        };

        await trx
          .insertInto("outbox")
          .values({
            aggregate_type: "inventory",
            aggregate_id: `${storeId}:${productId}`,
            event_type: EventTypes.INVENTORY_STOCK_UPDATED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify(stockUpdatePayload),
            correlation_id: correlationId || null,
            created_at: new Date(),
            published_at: null,
          })
          .execute();

        this.logger.info("Stock reserved successfully", {
          reservationId: reservation.id,
          storeId,
          productId,
          quantity,
          expiresAt: reservation.expires_at.toISOString(),
          correlationId,
        });

        return {
          reservationId: reservation.id,
          expiresAt: reservation.expires_at,
        };
      });
    } catch (error) {
      this.logger.error("Failed to reserve stock", error as Error, {
        storeId,
        productId,
        quantity,
        correlationId,
      });
      throw error;
    }
  }

  /**
   * Confirm reservation (called by checkout after payment succeeds)
   */
  async confirmReservation(
    reservationId: string,
    orderId: string,
    correlationId?: string,
  ): Promise<boolean> {
    try {
      return await this.db.db.transaction().execute(async (trx) => {
        // Update reservation status
        const result = await trx
          .updateTable("reservations")
          .set({
            status: "CONFIRMED",
            updated_at: new Date(),
          })
          .where("id", "=", reservationId)
          .where("status", "=", "ACTIVE")
          .returning(["store_id", "product_id", "quantity"])
          .executeTakeFirst();

        if (!result) {
          this.logger.warn("Reservation not found or already confirmed", {
            reservationId,
            orderId,
            correlationId,
          });
          return false;
        }

        // Note: We don't move from reserved to available - it's sold now
        // The reserved quantity stays reserved and will be decremented on fulfillment
        // For this simplified version, we just mark as confirmed

        // Publish confirmed event
        await trx
          .insertInto("outbox")
          .values({
            aggregate_type: "inventory",
            aggregate_id: `${result.store_id}:${result.product_id}`,
            event_type: EventTypes.INVENTORY_CONFIRMED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify({
              reservation_id: reservationId,
              order_id: orderId,
              store_id: result.store_id,
              product_id: result.product_id,
              quantity: result.quantity,
            }),
            correlation_id: correlationId || null,
            created_at: new Date(),
            published_at: null,
          })
          .execute();

        this.logger.info("Reservation confirmed", {
          reservationId,
          orderId,
          storeId: result.store_id,
          productId: result.product_id,
          correlationId,
        });

        return true;
      });
    } catch (error) {
      this.logger.error("Failed to confirm reservation", error as Error, {
        reservationId,
        orderId,
        correlationId,
      });
      throw error;
    }
  }

  /**
   * Release reservation (compensation on checkout failure)
   */
  async releaseReservation(
    reservationId: string,
    reason: string,
    correlationId?: string,
  ): Promise<{ status: boolean; message: string }> {
    try {
      return await this.db.db.transaction().execute(async (trx) => {
        // Get reservation details
        const reservation: Reservation | undefined = await trx
          .selectFrom("reservations")
          .selectAll()
          .where("id", "=", reservationId)
          .executeTakeFirst();

        if (!reservation) {
          this.logger.warn("Reservation not found", {
            reservationId,
            reason,
            correlationId,
          });
          return { status: false, message: "Reservation not found" };
        }

        // Only release from ACTIVE state to prevent double-release
        if (reservation.status !== "ACTIVE") {
          this.logger.warn("Reservation not in ACTIVE state", {
            reservationId,
            status: reservation.status,
            reason,
            correlationId,
          });
          return { 
            status: false, 
            message: `Cannot release ${reservation.status} reservation` 
          };
        }

        const now = new Date();

        // Return stock to available
        await trx
          .updateTable("inventory")
          .set({
            available_quantity: sql`available_quantity + ${reservation.quantity}`,
            reserved_quantity: sql`reserved_quantity - ${reservation.quantity}`,
            version: sql`version + 1`,
            updated_at: now,
          })
          .where("store_id", "=", reservation.store_id)
          .where("product_id", "=", reservation.product_id)
          .execute();

        // Update reservation status
        await trx
          .updateTable("reservations")
          .set({
            status: "RELEASED",
            updated_at: now,
          })
          .where("id", "=", reservationId)
          .execute();

        // Publish released event
        await trx
          .insertInto("outbox")
          .values({
            aggregate_type: "inventory",
            aggregate_id: `${reservation.store_id}:${reservation.product_id}`,
            event_type: EventTypes.INVENTORY_RELEASED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify({
              reservation_id: reservationId,
              store_id: reservation.store_id,
              product_id: reservation.product_id,
              quantity: reservation.quantity,
              reason,
            }),
            correlation_id: correlationId || null,
            created_at: now,
            published_at: null,
          })
          .execute();

        // Publish stock update event
        const updatedInventory = await trx
          .selectFrom("inventory")
          .select(["available_quantity", "reserved_quantity"])
          .where("store_id", "=", reservation.store_id)
          .where("product_id", "=", reservation.product_id)
          .executeTakeFirstOrThrow();

        await trx
          .insertInto("outbox")
          .values({
            aggregate_type: "inventory",
            aggregate_id: `${reservation.store_id}:${reservation.product_id}`,
            event_type: EventTypes.INVENTORY_STOCK_UPDATED,
            event_id: sql`uuid_generate_v4()`,
            payload: JSON.stringify({
              store_id: reservation.store_id,
              product_id: reservation.product_id,
              available_quantity: updatedInventory.available_quantity,
              reserved_quantity: updatedInventory.reserved_quantity,
            }),
            correlation_id: correlationId || null,
            created_at: now,
            published_at: null,
          })
          .execute();

        this.logger.info("Reservation released", {
          reservationId,
          storeId: reservation.store_id,
          productId: reservation.product_id,
          quantity: reservation.quantity,
          reason,
          correlationId,
        });
        return { status: true, message: "Reservation released" };
      });
    } catch (error) {
      this.logger.error(
        "Failed to release reservation",
        error as Error,
        {
          reservationId,
          reason,
          correlationId,
        },
      );
      // Rethrow to distinguish from business logic failures
      throw error;
    }
  }

  /**
   * Check stock availability (for early rejection cache)
   */
  async getStockLevel(
    storeId: string,
    productId: string,
  ): Promise<number | null> {
    try {
      const result = await this.db.db
        .selectFrom("inventory")
        .select("available_quantity")
        .where("store_id", "=", storeId)
        .where("product_id", "=", productId)
        .executeTakeFirst();

      return result?.available_quantity ?? null;
    } catch (error) {
      this.logger.error("Failed to get stock level", error as Error, {
        storeId,
        productId,
      });
      return null;
    }
  }

  /**
   * Expire old reservations (background job)
   */
  async expireReservations(): Promise<number> {
    try {
      return await this.db.db.transaction().execute(async (trx) => {
        // Find expired reservations
        const expiredReservations = await trx
          .selectFrom("reservations")
          .selectAll()
          .where("status", "=", "ACTIVE")
          .where("expires_at", "<", new Date())
          .execute();

        if (expiredReservations.length === 0) {
          return 0;
        }

        this.logger.info("Expiring reservations", {
          count: expiredReservations.length,
        });

        // Release each reservation
        for (const reservation of expiredReservations) {
          // Return stock
          await trx
            .updateTable("inventory")
            .set({
              available_quantity: sql`available_quantity + ${reservation.quantity}`,
              reserved_quantity: sql`reserved_quantity - ${reservation.quantity}`,
              version: sql`version + 1`,
              updated_at: new Date(),
            })
            .where("store_id", "=", reservation.store_id)
            .where("product_id", "=", reservation.product_id)
            .execute();

          // Update reservation status
          await trx
            .updateTable("reservations")
            .set({
              status: "EXPIRED",
              updated_at: new Date(),
            })
            .where("id", "=", reservation.id)
            .execute();

          // Publish events
          await trx
            .insertInto("outbox")
            .values({
              aggregate_type: "inventory",
              aggregate_id: `${reservation.store_id}:${reservation.product_id}`,
              event_type: EventTypes.INVENTORY_RELEASED,
              event_id: sql`uuid_generate_v4()`,
              payload: JSON.stringify({
                reservation_id: reservation.id,
                store_id: reservation.store_id,
                product_id: reservation.product_id,
                quantity: reservation.quantity,
                reason: "expired",
              }),
              correlation_id: null,
              created_at: new Date(),
              published_at: null,
            })
            .execute();
        }

        this.logger.info("Reservations expired", {
          count: expiredReservations.length,
        });

        return expiredReservations.length;
      });
    } catch (error) {
      this.logger.error("Failed to expire reservations", error as Error);
      return 0;
    }
  }
}
