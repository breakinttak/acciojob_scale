# Event Schemas

All events use this envelope:

```json
{
  "event_id": "uuid",
  "event_type": "inventory.reserved",
  "timestamp": "2024-01-01T00:00:00Z",
  "correlation_id": "uuid",
  "version": "1",
  "payload": {}
}
```

## Inventory Events

### inventory.reserved
```json
{
  "reservation_id": "uuid",
  "store_id": "string",
  "product_id": "string",
  "quantity": 1,
  "expires_at": "2024-01-01T00:10:00Z"
}
```

### inventory.confirmed
```json
{
  "reservation_id": "uuid",
  "order_id": "uuid"
}
```

### inventory.released
```json
{
  "reservation_id": "uuid",
  "reason": "expired|cancelled|failed"
}
```

### inventory.stock_updated
```json
{
  "store_id": "string",
  "product_id": "string",
  "available_quantity": 100,
  "reserved_quantity": 5
}
```

## Order Events

### order.created
```json
{
  "order_id": "uuid",
  "user_id": "string",
  "reservation_id": "uuid",
  "status": "PENDING"
}
```

### order.confirmed
```json
{
  "order_id": "uuid",
  "payment_id": "string"
}
```

### order.failed
```json
{
  "order_id": "uuid",
  "reason": "payment_failed|inventory_unavailable|timeout"
}
```

## Payment Events

### payment.initiated
```json
{
  "payment_id": "uuid",
  "order_id": "uuid",
  "amount": 1999
}
```

### payment.succeeded
```json
{
  "payment_id": "uuid",
  "order_id": "uuid"
}
```

### payment.failed
```json
{
  "payment_id": "uuid",
  "order_id": "uuid",
  "error": "string"
}
```

## Ordering Guarantees

- Events with the same `store_id + product_id` are ordered (Kafka partition key)
- Consumers must be idempotent (dedupe on `event_id`)
- Outbox pattern ensures at-least-once delivery
