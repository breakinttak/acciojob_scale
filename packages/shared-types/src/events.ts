// Event schemas for Kafka topics

// Inventory events
export interface InventoryReservedPayload {
  reservation_id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  expires_at: string;
  user_id?: string;
}

export interface InventoryConfirmedPayload {
  reservation_id: string;
  order_id: string;
  store_id: string;
  product_id: string;
  quantity: number;
}

export interface InventoryReleasedPayload {
  reservation_id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  reason: 'expired' | 'cancelled' | 'failed';
}

export interface InventoryStockUpdatedPayload {
  store_id: string;
  product_id: string;
  available_quantity: number;
  reserved_quantity: number;
}

// Order events
export interface OrderCreatedPayload {
  order_id: string;
  user_id: string;
  reservation_id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  total_amount: number;
  status: 'PENDING';
}

export interface OrderConfirmedPayload {
  order_id: string;
  payment_id: string;
  user_id: string;
}

export interface OrderFailedPayload {
  order_id: string;
  user_id: string;
  reason: 'payment_failed' | 'inventory_unavailable' | 'timeout' | 'unknown';
}

// Payment events
export interface PaymentInitiatedPayload {
  payment_id: string;
  order_id: string;
  amount: number;
  user_id: string;
}

export interface PaymentSucceededPayload {
  payment_id: string;
  order_id: string;
  amount: number;
}

export interface PaymentFailedPayload {
  payment_id: string;
  order_id: string;
  error: string;
}

// Event type constants - all mapped to 3 Kafka topics
export const EventTypes = {
  // Inventory events -> 'inventory' topic
  INVENTORY_RESERVED: 'inventory.reserved',
  INVENTORY_CONFIRMED: 'inventory.confirmed',
  INVENTORY_RELEASED: 'inventory.released',
  INVENTORY_STOCK_UPDATED: 'inventory.stock_updated',
  
  // Order events -> 'order' topic
  ORDER_CREATED: 'order.created',
  ORDER_CONFIRMED: 'order.confirmed',
  ORDER_FAILED: 'order.failed',
  
  // Payment events -> 'payment' topic
  PAYMENT_INITIATED: 'payment.initiated',
  PAYMENT_SUCCEEDED: 'payment.succeeded',
  PAYMENT_FAILED: 'payment.failed',
} as const;

export type EventType = typeof EventTypes[keyof typeof EventTypes];

// Map event types to Kafka topics (3 topics total)
export const EVENT_TO_TOPIC_MAP: Record<EventType, string> = {
  'inventory.reserved': 'inventory',
  'inventory.confirmed': 'inventory',
  'inventory.released': 'inventory',
  'inventory.stock_updated': 'inventory',
  
  'order.created': 'order',
  'order.confirmed': 'order',
  'order.failed': 'order',
  
  'payment.initiated': 'payment',
  'payment.succeeded': 'payment',
  'payment.failed': 'payment',
};

// Get topic name for an event type
export function getTopicForEvent(eventType: EventType): string {
  return EVENT_TO_TOPIC_MAP[eventType] || 'inventory';
}
