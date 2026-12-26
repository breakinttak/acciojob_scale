-- Additional performance indexes

-- Hot path: reservation lookup
CREATE INDEX idx_reservations_id_status ON reservations(id, status);

-- Outbox processing
CREATE INDEX idx_outbox_created_at ON outbox(created_at) WHERE published_at IS NULL;

-- Order lookups
CREATE INDEX idx_orders_reservation ON orders(reservation_id);

-- Partial index for active reservations (most queries)
CREATE INDEX idx_reservations_active ON reservations(id) WHERE status = 'ACTIVE';
