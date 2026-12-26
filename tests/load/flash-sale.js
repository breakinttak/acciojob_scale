import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

// Custom metrics
const oversellCount = new Rate('oversell_rate');
const reservationLatency = new Trend('reservation_latency');
const checkoutLatency = new Trend('checkout_latency');

// Load test configuration
export const options = {
  scenarios: {
    flash_sale_spike: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 100 },   // Ramp up
        { duration: '30s', target: 500 },   // Spike
        { duration: '20s', target: 10000 },  // Peak
        { duration: '20s', target: 500 },   // Cool down
        { duration: '10s', target: 0 },     // End
      ],
    },
  },
  thresholds: {
    'http_req_duration{scenario:flash_sale_spike}': ['p95<500'],
    'http_req_failed{scenario:flash_sale_spike}': ['rate<0.1'],
    'oversell_rate': ['rate==0'], // Zero tolerance for overselling
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const STORE_ID = __ENV.STORE_ID || 'store_001';
const PRODUCT_ID = __ENV.PRODUCT_ID || 'prod_001';

export function setup() {
  // Setup test data
  const setupPayload = JSON.stringify({
    store_id: STORE_ID,
    product_id: PRODUCT_ID,
    stock: 100,
    users: 1000,
  });

  const setupRes = http.post(`${BASE_URL}/api/eval/setup`, setupPayload, {
    headers: { 'Content-Type': 'application/json' },
  });

  return JSON.parse(setupRes.body);
}

export default function (data) {
  const user = data.users[Math.floor(Math.random() * data.users.length)];
  
  // Reserve inventory
  const reservePayload = JSON.stringify({
    store_id: STORE_ID,
    product_id: PRODUCT_ID,
    qty: 1,
  });

  const reserveRes = http.post(
    `${BASE_URL}/api/cart/reserve`,
    reservePayload,
    {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${user.token}`,
      },
      tags: { name: 'reserve' },
    }
  );

  reservationLatency.add(reserveRes.timings.duration);

  const reserveOk = check(reserveRes, {
    'reserve status is 200 or 409': (r) => r.status === 200 || r.status === 409,
    'reserve not 500': (r) => r.status !== 500,
  });

  if (reserveRes.status === 200) {
    const { reservation_id } = JSON.parse(reserveRes.body);
    
    sleep(0.5); // Simulate user thinking time
    
    // Checkout
    const checkoutPayload = JSON.stringify({
      reservation_id: reservation_id,
    });

    const checkoutRes = http.post(
      `${BASE_URL}/api/checkout`,
      checkoutPayload,
      {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`,
          'Idempotency-Key': `${user.id}-${reservation_id}`,
        },
        tags: { name: 'checkout' },
      }
    );

    checkoutLatency.add(checkoutRes.timings.duration);

    check(checkoutRes, {
      'checkout status is 200': (r) => r.status === 200,
      'checkout not 500': (r) => r.status !== 500,
    });
  }

  sleep(1);
}

export function teardown(data) {
  // Verify no overselling occurred
  const verifyRes = http.get(`${BASE_URL}/api/eval/verify?store_id=${STORE_ID}&product_id=${PRODUCT_ID}`);
  
  if (verifyRes.status === 200) {
    const result = JSON.parse(verifyRes.body);
    console.log(`\n=== Oversell Verification ===`);
    console.log(`Initial stock: ${result.initial_stock}`);
    console.log(`Confirmed orders: ${result.confirmed_orders}`);
    console.log(`Oversold: ${result.oversold}`);
    console.log(`===========================\n`);
    
    if (result.oversold > 0) {
      oversellCount.add(1);
    } else {
      oversellCount.add(0);
    }
  }
}
