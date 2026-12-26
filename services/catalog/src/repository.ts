import { DatabaseClient } from '@blinkut/database';
import { AppLogger } from '@blinkut/logger';

export interface ProductWithStock {
  id: string;
  name: string;
  price: number;
  is_flash_sale: boolean;
  store_id: string;
  available_quantity: number;
  reserved_quantity: number;
}

export class CatalogRepository {
  constructor(
    private db: DatabaseClient,
    private logger: AppLogger,
  ) {}

  /**
   * Get products for a store with current stock levels
   * This is the fallback when cache misses
   */
  async getProductsForStore(storeId: string): Promise<ProductWithStock[]> {
    try {
      const products = await this.db.db
        .selectFrom('products as p')
        .leftJoin('inventory as i', (join) =>
          join
            .onRef('i.product_id', '=', 'p.id')
            .on('i.store_id', '=', storeId)
        )
        .select([
          'p.id',
          'p.name',
          'p.price',
          'p.is_flash_sale',
          'i.store_id',
          'i.available_quantity',
          'i.reserved_quantity',
        ])
        .execute();

      // Convert to expected format
      return products.map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        is_flash_sale: p.is_flash_sale,
        store_id: p.store_id || storeId,
        available_quantity: p.available_quantity || 0,
        reserved_quantity: p.reserved_quantity || 0,
      }));
    } catch (error) {
      this.logger.error('Failed to fetch products from database', error as Error, {
        storeId,
      });
      throw error;
    }
  }

  /**
   * Get single product with stock
   */
  async getProduct(storeId: string, productId: string): Promise<ProductWithStock | null> {
    try {
      const product = await this.db.db
        .selectFrom('products as p')
        .leftJoin('inventory as i', (join) =>
          join
            .onRef('i.product_id', '=', 'p.id')
            .on('i.store_id', '=', storeId)
        )
        .select([
          'p.id',
          'p.name',
          'p.price',
          'p.is_flash_sale',
          'i.store_id',
          'i.available_quantity',
          'i.reserved_quantity',
        ])
        .where('p.id', '=', productId)
        .executeTakeFirst();

      if (!product) {
        return null;
      }

      return {
        id: product.id,
        name: product.name,
        price: product.price,
        is_flash_sale: product.is_flash_sale,
        store_id: product.store_id || storeId,
        available_quantity: product.available_quantity || 0,
        reserved_quantity: product.reserved_quantity || 0,
      };
    } catch (error) {
      this.logger.error('Failed to fetch product from database', error as Error, {
        storeId,
        productId,
      });
      throw error;
    }
  }

  /**
   * Check if event was already processed (idempotency)
   */
  async isEventProcessed(eventId: string, consumerName: string): Promise<boolean> {
    try {
      const result = await this.db.db
        .selectFrom('processed_events')
        .select('event_id')
        .where('event_id', '=', eventId)
        .where('consumer_name', '=', consumerName)
        .executeTakeFirst();

      return !!result;
    } catch (error) {
      this.logger.error('Failed to check processed event', error as Error, {
        eventId,
        consumerName,
      });
      return false;
    }
  }

  /**
   * Mark event as processed (idempotency)
   */
  async markEventProcessed(eventId: string, consumerName: string): Promise<void> {
    try {
      await this.db.db
        .insertInto('processed_events')
        .values({
          event_id: eventId,
          consumer_name: consumerName,
          processed_at: new Date(),
        })
        .onConflict((oc) => oc.column('event_id').doNothing())
        .execute();
    } catch (error) {
      this.logger.error('Failed to mark event as processed', error as Error, {
        eventId,
        consumerName,
      });
      throw error;
    }
  }
}
