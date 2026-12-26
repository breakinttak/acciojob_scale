import autocannon from 'autocannon';

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:3000';
const TEST_USER_ID = `testuser_${Date.now()}`;
const STORE_ID = 'store_001';
const PRODUCT_ID = 'prod_001';

console.log('Gateway End-to-End Test');
console.log('======================');
console.log(`Gateway URL: ${GATEWAY_URL}`);
console.log(`Test User ID: ${TEST_USER_ID}`);
console.log('');

async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function testHealthCheck() {
  console.log('1. Testing health check...');
  try {
    const response = await fetch(`${GATEWAY_URL}/health`);
    const data = await response.json();
    console.log(`   Status: ${response.status}`);
    console.log(`   Response:`, JSON.stringify(data, null, 2));
    return response.ok;
  } catch (error) {
    console.error(`   Error: ${error.message}`);
    return false;
  }
}

async function testCatalog() {
  console.log('\n2. Testing catalog access through gateway...');
  try {
    const response = await fetch(
      `${GATEWAY_URL}/api/stores/${STORE_ID}/products/${PRODUCT_ID}`,
      {
        headers: {
          'x-user-id': TEST_USER_ID,
        },
      }
    );
    const data = await response.json();
    console.log(`   Status: ${response.status}`);
    console.log(`   Product:`, JSON.stringify(data, null, 2));
    return response.ok;
  } catch (error) {
    console.error(`   Error: ${error.message}`);
    return false;
  }
}

async function testAddToCart() {
  console.log('\n3. Testing add to cart through gateway...');
  try {
    const response = await fetch(`${GATEWAY_URL}/api/cart/reserve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': TEST_USER_ID,
      },
      body: JSON.stringify({
        store_id: STORE_ID,
        product_id: PRODUCT_ID,
        qty: 2,
      }),
    });
    const data = await response.json();
    console.log(`   Status: ${response.status}`);
    console.log(`   Response:`, JSON.stringify(data, null, 2));
    return { success: response.ok, reservationId: data.reservation_id };
  } catch (error) {
    console.error(`   Error: ${error.message}`);
    return { success: false };
  }
}

async function testCheckout() {
  console.log('\n4. Testing checkout through gateway...');
  try {
    const idempotencyKey = `test_${Date.now()}_${Math.random().toString(36).substring(7)}`;
    const response = await fetch(`${GATEWAY_URL}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': TEST_USER_ID,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        store_id: STORE_ID,
        address: {
          street: '123 Test St',
          city: 'Test City',
          state: 'TS',
          zip: '12345',
          country: 'US',
        },
      }),
    });
    const data = await response.json();
    console.log(`   Status: ${response.status}`);
    console.log(`   Response:`, JSON.stringify(data, null, 2));
    return { success: response.ok, orderId: data.order_id };
  } catch (error) {
    console.error(`   Error: ${error.message}`);
    return { success: false };
  }
}

async function testOrderStatus(orderId) {
  console.log('\n5. Testing order status through gateway...');
  try {
    const response = await fetch(`${GATEWAY_URL}/api/orders/${orderId}`, {
      headers: {
        'x-user-id': TEST_USER_ID,
      },
    });
    const data = await response.json();
    console.log(`   Status: ${response.status}`);
    console.log(`   Order:`, JSON.stringify(data, null, 2));
    return response.ok;
  } catch (error) {
    console.error(`   Error: ${error.message}`);
    return false;
  }
}

async function testRateLimiting() {
  console.log('\n6. Testing rate limiting (100 requests/minute)...');
  
  const options = {
    url: `${GATEWAY_URL}/api/stores/${STORE_ID}/products/${PRODUCT_ID}`,
    connections: 10,
    duration: 5,
    headers: {
      'x-user-id': TEST_USER_ID,
    },
  };

  return new Promise((resolve) => {
    const instance = autocannon(options, (err, result) => {
      if (err) {
        console.error(`   Error: ${err.message}`);
        resolve(false);
        return;
      }

      console.log(`   Total requests: ${result.requests.total}`);
      console.log(`   Requests/sec: ${result.requests.average}`);
      console.log(`   2xx responses: ${result['2xx']}`);
      console.log(`   4xx responses: ${result['4xx']}`);
      console.log(`   5xx responses: ${result['5xx']}`);
      console.log(`   Non-2xx responses: ${result.non2xx}`);
      
      if (result['4xx'] > 0) {
        console.log(`   Rate limiting is working (got ${result['4xx']} 429 responses)`);
      }
      
      resolve(true);
    });

    autocannon.track(instance, { renderProgressBar: false });
  });
}

async function testAuthFailure() {
  console.log('\n7. Testing authentication failure...');
  try {
    const response = await fetch(`${GATEWAY_URL}/api/cart/add`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        store_id: STORE_ID,
        product_id: PRODUCT_ID,
        quantity: 1,
      }),
    });
    const data = await response.json();
    console.log(`   Status: ${response.status}`);
    console.log(`   Response:`, JSON.stringify(data, null, 2));
    
    if (response.status === 401) {
      console.log(`   Authentication protection is working!`);
      return true;
    } else {
      console.log(`   Warning: Expected 401, got ${response.status}`);
      return false;
    }
  } catch (error) {
    console.error(`   Error: ${error.message}`);
    return false;
  }
}

async function runTests() {
  console.log('Starting gateway end-to-end tests...\n');

  const results = {
    healthCheck: await testHealthCheck(),
    authFailure: await testAuthFailure(),
    catalog: await testCatalog(),
  };

  const addToCartResult = await testAddToCart();
  results.addToCart = addToCartResult.success;

  await delay(1000);

  const checkoutResult = await testCheckout();
  results.checkout = checkoutResult.success;

  if (checkoutResult.success && checkoutResult.orderId) {
    await delay(1000);
    results.orderStatus = await testOrderStatus(checkoutResult.orderId);
  }

  await delay(2000);
  results.rateLimiting = await testRateLimiting();

  console.log('\n\nTest Summary');
  console.log('============');
  Object.entries(results).forEach(([test, passed]) => {
    const status = passed ? 'PASS' : 'FAIL';
    console.log(`${test.padEnd(20)} ${status}`);
  });

  const totalTests = Object.keys(results).length;
  const passedTests = Object.values(results).filter(Boolean).length;
  
  console.log(`\nTotal: ${passedTests}/${totalTests} tests passed`);
  
  process.exit(passedTests === totalTests ? 0 : 1);
}

runTests().catch(error => {
  console.error('Test suite failed:', error);
  process.exit(1);
});
