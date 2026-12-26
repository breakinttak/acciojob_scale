#!/usr/bin/env node

const autocannon = require('autocannon');

// Test configuration
const TEST_DURATION = parseInt(process.env.TEST_DURATION || '30');
const CONNECTIONS = parseInt(process.env.TEST_CONNECTIONS || '100');
const PIPELINING = parseInt(process.env.TEST_PIPELINING || '10');

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:3000';
const STORE_ID = process.env.STORE_ID || 'store_001';
const PRODUCT_ID = process.env.PRODUCT_ID || 'prod_001';

console.log('\n Starting Autocannon Load Tests\n');
console.log(`  Gateway URL: ${GATEWAY_URL}`);
console.log(`  Duration: ${TEST_DURATION}s`);
console.log(`  Connections: ${CONNECTIONS}`);
console.log(`  Pipelining: ${PIPELINING}`);

console.log('\n' + '='.repeat(60) + '\n');

async function runTest(name, config) {
  console.log(`\nTest: ${name}`);
  console.log('─'.repeat(60));
  
  return new Promise((resolve, reject) => {
    const instance = autocannon(config, (err, result) => {
      if (err) {
        console.error(` Test failed: ${err.message}`);
        reject(err);
        return;
      }

      console.log('\n Results:');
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
        console.log('\n  Warning: High error rate detected!');
      }

      resolve(result);
    });

    autocannon.track(instance, { renderProgressBar: true });
  });
}

async function main() {
  const results = {};

  try {
    // Test 1: Health Check
    results.healthCheck = await runTest('Health Check - Gateway', {
      url: `${GATEWAY_URL}/health`,
      duration: 10,
      connections: 50,
      pipelining: 1,
    });

    // Test 2: Reserve Inventory (Critical Path)
    results.reserve = await runTest('Reserve Inventory', {
      url: `${GATEWAY_URL}/api/cart/reserve`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-user-id': 'test-user-' + Date.now(),
      },
      body: JSON.stringify({
        store_id: STORE_ID,
        product_id: PRODUCT_ID,
        qty: 1,
      }),
      duration: TEST_DURATION,
      connections: CONNECTIONS,
      pipelining: PIPELINING,
    });

    // Test 3: Get Products (Catalog - Read Path)
    results.catalog = await runTest('Get Products - Catalog', {
      url: `${GATEWAY_URL}/api/stores/${STORE_ID}/products/${PRODUCT_ID}`,
      duration: TEST_DURATION,
      connections: CONNECTIONS,
      pipelining: PIPELINING,
    });

    // Print Summary
    console.log('\n' + '='.repeat(60));
    console.log('\n SUMMARY\n');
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
      console.log(`\n Total Successful Reservations: ${totalReservations}`);
      console.log('  Note: Verify in database that no overselling occurred');
      console.log('   Query: SELECT available_quantity, reserved_quantity FROM inventory WHERE product_id = \'prod_001\';');
    }

    console.log('\n Load tests completed!\n');
    process.exit(0);

  } catch (error) {
    console.error('\n Load test failed:', error.message);
    process.exit(1);
  }
}

main();
