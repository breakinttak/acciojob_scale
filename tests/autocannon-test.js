#!/usr/bin/env node

const autocannon = require('autocannon');

// Test configuration
const TEST_DURATION = 30; // seconds
const CONNECTIONS = 100;
const PIPELINING = 10;

const INVENTORY_URL = process.env.INVENTORY_URL || 'http://localhost:3002';
const CATALOG_URL = process.env.CATALOG_URL || 'http://localhost:3001';
const CHECKOUT_URL = process.env.CHECKOUT_URL || 'http://localhost:3003';

console.log('\n🚀 Starting Autocannon Load Tests\n');
console.log('Configuration:');
console.log(`  Duration: ${TEST_DURATION}s`);
console.log(`  Connections: ${CONNECTIONS}`);
console.log(`  Pipelining: ${PIPELINING}`);
console.log(`  Inventory URL: ${INVENTORY_URL}`);
console.log(`  Catalog URL: ${CATALOG_URL}`);
console.log(`  Checkout URL: ${CHECKOUT_URL}`);
console.log('\n' + '='.repeat(60) + '\n');

async function runTest(name, config) {
  console.log(`\n📊 Test: ${name}`);
  console.log('─'.repeat(60));
  
  return new Promise((resolve, reject) => {
    const instance = autocannon(config, (err, result) => {
      if (err) {
        console.error(`❌ Test failed: ${err.message}`);
        reject(err);
        return;
      }

      console.log('\n✅ Results:');
      console.log(`  Requests:     ${result.requests.total}`);
      console.log(`  Duration:     ${result.duration}s`);
      console.log(`  Throughput:   ${Math.round(result.requests.average)} req/s`);
      console.log(`  Latency:`);
      console.log(`    - Mean:     ${result.latency.mean.toFixed(2)}ms`);
      console.log(`    - p50:      ${result.latency.p50}ms`);
      console.log(`    - p95:      ${result.latency.p95}ms`);
      console.log(`    - p99:      ${result.latency.p99}ms`);
      console.log(`  Errors:       ${result.errors}`);
      console.log(`  Timeouts:     ${result.timeouts}`);
      console.log(`  2xx:          ${result['2xx']}`);
      console.log(`  Non-2xx:      ${result.non2xx}`);
      
      const errorRate = (result.non2xx / result.requests.total * 100).toFixed(2);
      console.log(`  Error Rate:   ${errorRate}%`);

      if (result.errors > 0 || result.non2xx > result.requests.total * 0.01) {
        console.log('\n⚠️  Warning: High error rate detected!');
      }

      resolve(result);
    });

    autocannon.track(instance, { renderProgressBar: true });
  });
}

async function main() {
  const results = {};

  try {
    // Test 1: Health Check (Inventory)
    results.healthCheck = await runTest('Health Check - Inventory', {
      url: `${INVENTORY_URL}/health`,
      duration: 10,
      connections: 50,
      pipelining: 1,
    });

    // Test 2: Reserve Inventory (Critical Path)
    results.reserve = await runTest('Reserve Inventory', {
      url: `${INVENTORY_URL}/api/cart/reserve`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-user-id': 'test-user-' + Date.now(),
        'x-correlation-id': 'load-test-' + Date.now(),
      },
      body: JSON.stringify({
        store_id: 'store_001',
        product_id: 'prod_001',
        qty: 1,
      }),
      duration: TEST_DURATION,
      connections: CONNECTIONS,
      pipelining: PIPELINING,
    });

    // Test 3: Get Products (Catalog - Read Path)
    results.catalog = await runTest('Get Products - Catalog', {
      url: `${CATALOG_URL}/api/stores/store_001/products`,
      duration: TEST_DURATION,
      connections: CONNECTIONS,
      pipelining: PIPELINING,
    });

    // Print Summary
    console.log('\n' + '='.repeat(60));
    console.log('\n📈 SUMMARY\n');
    console.log('Test                     | RPS    | p95 (ms) | Errors');
    console.log('─'.repeat(60));
    
    Object.entries(results).forEach(([name, result]) => {
      const rps = Math.round(result.requests.average);
      const p95 = result.latency.p95;
      const errors = result.errors + result.non2xx;
      console.log(`${name.padEnd(24)} | ${rps.toString().padEnd(6)} | ${p95.toString().padEnd(8)} | ${errors}`);
    });

    console.log('\n' + '='.repeat(60));
    
    // Check for zero-oversell (if reserve test was run)
    if (results.reserve) {
      const totalReservations = results.reserve['2xx'];
      console.log(`\n✅ Total Successful Reservations: ${totalReservations}`);
      console.log('⚠️  Note: Verify in database that no overselling occurred');
      console.log('   Query: SELECT available_quantity, reserved_quantity FROM inventory WHERE product_id = \'prod_001\';');
    }

    console.log('\n✅ Load tests completed!\n');
    process.exit(0);

  } catch (error) {
    console.error('\n❌ Load test failed:', error.message);
    process.exit(1);
  }
}

main();
