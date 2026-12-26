// Domain models

export interface Store {
  id: string;
  name: string;
  created_at: Date;
}

export interface Product {
  id: string;
  name: string;
  price: number;
  is_flash_sale: boolean;
  created_at: Date;
}

export interface Inventory {
  store_id: string;
  product_id: string;
  available_quantity: number;
  reserved_quantity: number;
  version: number;
  updated_at: Date;
}

export interface Reservation {
  id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  user_id: string | null;
  status: ReservationStatus;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

export type ReservationStatus = 'ACTIVE' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';

export interface Order {
  id: string;
  user_id: string;
  reservation_id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  total_amount: number;
  status: OrderStatus;
  idempotency_key: string | null;
  payment_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED';

export interface SagaState {
  id: string;
  order_id: string;
  current_step: string;
  status: SagaStatus;
  context: Record<string, any>;
  created_at: Date;
  updated_at: Date;
}

export type SagaStatus = 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'COMPENSATING';

export interface User {
  id: string;
  token: string;
  created_at: Date;
}
