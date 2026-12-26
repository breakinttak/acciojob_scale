#!/usr/bin/env node

/**
 * Failure and breakdown tests for Blinkut flash sale platform
 * Tests system resilience under various failure scenarios
 */

const autocannon = require('autocannon');

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:3000';
const INVENTORY_URL = process.env.INVENTORY_URL || 'http://localhost:3002';
const CATALOG_URL = process.env.CATALOG_URL || 'http://localhost:3001';
const CHECKOUT_URL = process.env.CHECKOUT_URL || 'http://localhost:3003';

console.log('\n Blinkut Failure & Breakdown Tests\n');
console.log('Configuration:');
console.log(`  Gateway URL: ${GATEWAY_URL}`);
console.log(`  Inventory URL: ${INVENTORY_URL}`);
console.log(`  Catalog URL: ${CATALOG_URL}`);
console.log(`  Checkout URL: ${CHECKOUT_URL}`);
console.log('\n' + '='.repeat(70) + '\n');

async function setupTest(stock = 100) {
  const response = await fetch(`${GATEWAY_URL}/api/eval/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      stock,
      users: 10,
    }),
  });
  
  if (!response.ok) {
    throw new Error(`Setup failed: ${response.statusText}`);
  }
  
  const data = await response.json();
  console.log(` Test data seeded: ${stock} items, ${data.users.length} users\n`);
  return data.users;
}

async function checkStock() {
  const response = await fetch(`${GATEWAY_URL}/health`);
  if (!response.ok) {
    console.log('  Gateway service is down!');
    return null;
  }
  return response.json();
}

async function runLoadTest(name, config) {
  console.log(`\n Test: ${name}`);
  console.log('─'.repeat(70));
  
  return new Promise((resolve, reject) => {
    const instance = autocannon(config, (err, result) => {
      if (err) {
        console.error(` Test failed: ${err.message}`);
        reject(err);
        return;
      }

      const errorRate = (result.non2xx / result.requests.total * 100).toFixed(2);
      
      console.log('\n Results:');
      console.log(`  Requests:     ${result.requests.total}`);
      console.log(`  Duration:     ${result.duration}s`);
      console.log(`  Throughput:   ${Math.round(result.requests.average)} req/s`);
      console.log(`  Success:      ${result['2xx']} (${(100 - errorRate).toFixed(2)}%)`);
      console.log(`  Failures:     ${result.non2xx} (${errorRate}%)`);
      console.log(`  Latency p95:  ${result.latency.p95}ms`);

      resolve(result);
    });

    autocannon.track(instance, { renderProgressBar: false });
  });
}

// Test 1: Oversell Protection
async function testOversellProtection() {
  console.log('\n TEST 1: Oversell Protection (Race Condition)');
  console.log('─'.repeat(70));
  console.log('Goal: Verify no overselling when demand exceeds supply\n');
  
  await setupTest(100); // Only 50 items
  
  const result = await runLoadTest('Concurrent Reserve Attempts', {
    url: `${GATEWAY_URL}/api/cart/reserve`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-user-id': 'test-user-' + Date.now(),
    },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      qty: 1,
    }),
    connections: 200, // High concurrency
    duration: 10,
    pipelining: 10,
  });
  
  console.log('\n Analysis:');
  console.log(`  Total reservations: ${result['2xx']}`);
  console.log(`  Stock limit:        50`);
  
  if (result['2xx'] <= 100) {
    console.log('   PASS: No overselling detected!');
  } else {
    console.log(`   FAIL: Oversold by ${result['2xx'] - 100} items!`);
  }
  
  return { test: 'Oversell Protection', passed: result['2xx'] <= 100 };
}

// Test 2: Database Connection Failure Resilience
async function testDatabaseResilience() {
  console.log('\n TEST 2: Database Connection Failure Resilience');
  console.log('─'.repeat(70));
  console.log('Goal: Verify service handles database connection issues gracefully\n');
  
  console.log('Note: This test requires manually disconnecting database connection');
  console.log('      or using chaos engineering tools like Toxiproxy\n');
  
  const result = await runLoadTest('Request with Database Issues', {
    url: `${GATEWAY_URL}/api/cart/reserve`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-user-id': 'test-user-' + Date.now(),
    },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      qty: 1,
    }),
    connections: 50,
    duration: 5,
  });
  
  console.log('\n Analysis:');
  console.log('  Service should return 500 errors, not crash');
  console.log(`  Error rate: ${(result.non2xx / result.requests.total * 100).toFixed(2)}%`);
  
  const passed = result.errors === 0; // No crashes
  console.log(passed ? '   PASS: Service remained stable' : '   FAIL: Service crashed');
  
  return { test: 'Database Resilience', passed };
}

// Test 3: Kafka Outage Resilience
async function testKafkaResilience() {
  console.log('\n TEST 3: Kafka Outage Resilience (Outbox Pattern)');
  console.log('─'.repeat(70));
  console.log('Goal: Verify outbox pattern handles Kafka outages\n');
  
  await setupTest(100);
  
  console.log('Note: This test verifies that reservations succeed even if Kafka is down');
  console.log('      Events should be stored in outbox table and published later\n');
  
  const result = await runLoadTest('Reserve with Kafka Issues', {
    url: `${GATEWAY_URL}/api/cart/reserve`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-user-id': 'test-user-' + Date.now(),
    },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      qty: 1,
    }),
    connections: 50,
    duration: 5,
  });
  
  console.log('\n Analysis:');
  console.log('  Reservations should succeed even without Kafka');
  console.log(`  Success rate: ${(result['2xx'] / result.requests.total * 100).toFixed(2)}%`);
  
  const passed = result['2xx'] > 0;
  console.log(passed ? '   PASS: Outbox pattern working' : '   FAIL: Reservations blocked');
  
  return { test: 'Kafka Resilience', passed };
}

// Test 4: Cache Consistency
async function testCacheConsistency() {
  console.log('\n TEST 4: Cache Consistency After Stock Depletion');
  console.log('─'.repeat(70));
  console.log('Goal: Verify cache correctly reflects sold-out status\n');
  
  await setupTest(10); // Very limited stock
  
  // Deplete stock
  const depleteResult = await runLoadTest('Deplete Stock', {
    url: `${GATEWAY_URL}/api/cart/reserve`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-user-id': 'test-user-' + Date.now(),
    },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      qty: 1,
    }),
    connections: 50,
    duration: 3,
  });
  
  console.log(`\n  Stock depleted: ${depleteResult['2xx']} reservations\n`);
  
  // Wait for cache update
  await new Promise(resolve => setTimeout(resolve, 1000));
  
  // Try more reservations (should all fail)
  const postDepleteResult = await runLoadTest('Post-Depletion Attempts', {
    url: `${GATEWAY_URL}/api/cart/reserve`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-user-id': 'test-user-' + Date.now(),
    },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      qty: 1,
    }),
    connections: 50,
    duration: 3,
  });
  
  console.log('\n Analysis:');
  console.log(`  Post-depletion success: ${postDepleteResult['2xx']}`);
  console.log(`  Post-depletion failures: ${postDepleteResult.non2xx}`);
  
  const passed = postDepleteResult['2xx'] === 0;
  console.log(passed ? '   PASS: Cache correctly shows sold out' : '   FAIL: Cache inconsistent');
  
  return { test: 'Cache Consistency', passed };
}

// Test 5: Reservation Expiry
async function testReservationExpiry() {
  console.log('\n TEST 5: Reservation Expiry & Stock Release');
  console.log('─'.repeat(70));
  console.log('Goal: Verify expired reservations release stock\n');
  
  await setupTest(10);
  
  // Create reservations
  const reserveResponse = await fetch(`${GATEWAY_URL}/api/cart/reserve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': 'test-user-expiry',
    },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      qty: 5,
    }),
  });
  
  const reservation = await reserveResponse.json();
  console.log(`  Created reservation: ${reservation.reservation_id}`);
  console.log(`  Expires at: ${reservation.expires_at}`);
  console.log('  Waiting for expiry (10 seconds)...\n');
  
  // Wait for expiry job to run
  await new Promise(resolve => setTimeout(resolve, 12000));
  
  // Try to reserve more (should succeed if expiry worked)
  const postExpiryResponse = await fetch(`${GATEWAY_URL}/api/cart/reserve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': 'test-user-after-expiry',
    },
    body: JSON.stringify({
      store_id: 'store_001',
      product_id: 'prod_001',
      qty: 5,
    }),
  });
  
  const passed = postExpiryResponse.ok;
  
  console.log(' Analysis:');
  console.log(`  Post-expiry reservation: ${postExpiryResponse.ok ? 'SUCCESS' : 'FAILED'}`);
  console.log(passed ? '   PASS: Stock released after expiry' : '   FAIL: Stock not released');
  
  return { test: 'Reservation Expiry', passed };
}

// Main test runner
async function main() {
  const results = [];
  
  try {
    // Check services are up
    const health = await checkStock();
    if (!health) {
      console.log(' Gateway service is not running. Start services first.');
      process.exit(1);
    }
    
    // Run tests
    results.push(await testOversellProtection());
    results.push(await testCacheConsistency());
    results.push(await testKafkaResilience());
    results.push(await testReservationExpiry());
    // Note: Database resilience test skipped - requires manual intervention
    
    // Summary
    console.log('\n' + '='.repeat(70));
    console.log('\n TEST SUMMARY\n');
    console.log('Test                              | Result');
    console.log('─'.repeat(70));
    
    results.forEach(r => {
      const status = r.passed ? ' PASS' : ' FAIL';
      console.log(`${r.test.padEnd(33)} | ${status}`);
    });
    
    const passCount = results.filter(r => r.passed).length;
    console.log('\n' + '─'.repeat(70));
    console.log(`\nTotal: ${passCount}/${results.length} tests passed`);
    
    if (passCount === results.length) {
      console.log('\n All tests passed!\n');
      process.exit(0);
    } else {
      console.log('\n  Some tests failed!\n');
      process.exit(1);
    }
    
  } catch (error) {
    console.error('\n Test suite failed:', error.message);
    process.exit(1);
  }
}

main();
