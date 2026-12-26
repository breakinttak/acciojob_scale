// API request/response types

// Reserve inventory
export interface ReserveInventoryRequest {
  store_id: string;
  product_id: string;
  qty: number;
}

export interface ReserveInventoryResponse {
  reservation_id: string;
  expires_at: string;
}

// Checkout
export interface CheckoutRequest {
  reservation_id: string;
}

export interface CheckoutResponse {
  order_id: string;
  status: ApiOrderStatus;
  payment_intent_id?: string;
  client_secret?: string;
}

// Order
export interface OrderResponse {
  id: string;
  user_id: string;
  reservation_id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  total_amount: number;
  status: ApiOrderStatus;
  payment_id: string | null;
  created_at: string;
  updated_at: string;
}

export type ApiOrderStatus = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED';

// Product catalog
export interface ApiProduct {
  id: string;
  name: string;
  price: number;
  is_flash_sale: boolean;
  available_quantity: number;
  store_id: string;
}

export interface ProductListResponse {
  products: ApiProduct[];
  store_id: string;
}

// Payment webhook
export interface PaymentWebhookPayload {
  payment_id: string;
  order_id: string;
  status: 'succeeded' | 'failed';
  amount?: number;
  error?: string;
}

// Eval endpoints (test)
export interface EvalSetupRequest {
  store_id: string;
  product_id: string;
  stock: number;
  users: number;
}

export interface EvalSetupResponse {
  users: Array<{
    id: string;
    token: string;
  }>;
}

// Error response
export interface ErrorResponse {
  error: string;
  code?: string;
  details?: unknown;
}
