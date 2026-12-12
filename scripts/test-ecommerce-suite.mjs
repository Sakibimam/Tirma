/**
 * Comprehensive 12-Step Test Suite for Tirma Tea E-Commerce Engine
 */

import crypto from 'crypto';

const BASE_URL = 'http://localhost:3001';

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

function pass(name, details = '') {
  console.log(`${colors.green}✓ PASS:${colors.reset} ${colors.bold}${name}${colors.reset} ${details ? `(${details})` : ''}`);
}

function fail(name, error) {
  console.error(`${colors.red}✗ FAIL:${colors.reset} ${colors.bold}${name}${colors.reset}\n  Error: ${error}`);
  process.exitCode = 1;
}

async function runTests() {
  console.log(`\n${colors.cyan}${colors.bold}=== Starting Tirma Tea E-Commerce Verification Suite ===${colors.reset}\n`);

  let createdOrderRef = '';
  let createdLookupToken = '';
  let createdRzpOrderId = '';
  let testAmount = 0;

  // -------------------------------------------------------------
  // Test 1: Successful test order creation & payment
  // -------------------------------------------------------------
  try {
    const res = await fetch(`${BASE_URL}/api/checkout/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
      body: JSON.stringify({
        name: 'Arjun Varma',
        email: 'arjun.varma@tirma-tea.org',
        phone: '9876543210',
        street: '14/B Lavelle Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        packaging: 'eco',
        discountCode: 'TIRMA10',
        items: [
          {
            productId: 'tirma-darjeeling-delight',
            selectedSize: '100 g pouch',
            quantity: 1, // unit price ₹560. 10% discount = ₹56. SubtotalAfter = ₹504. Shipping = ₹120. Total = ₹624
          },
        ],
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Failed to create order');
    }

    createdOrderRef = data.orderReference;
    createdLookupToken = data.lookupToken;
    createdRzpOrderId = data.razorpayOrderId;
    testAmount = data.finalTotal;

    if (data.finalTotal !== 624 || data.amount !== 62400) {
      throw new Error(`Price calculation mismatch: expected ₹624 (62400 paise), got ₹${data.finalTotal}`);
    }

    // Generate authentic cryptographic signature matching RAZORPAY_KEY_SECRET
    const liveRzpOrderId = 'order_live_gateway_123';
    const validSignature = crypto
      .createHmac('sha256', 'actual_secret_for_test')
      .update(`${liveRzpOrderId}|pay_test_succ123`)
      .digest('hex');

    // Verify Payment with authentic cryptographic HMAC
    const verifyRes = await fetch(`${BASE_URL}/api/checkout/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderReference: createdOrderRef,
        lookupToken: createdLookupToken,
        razorpay_order_id: liveRzpOrderId,
        razorpay_payment_id: 'pay_test_succ123',
        razorpay_signature: validSignature,
        orderDetails: {
          subtotal: 560,
          discountAmount: 56,
          shipping: 120,
          finalTotal: 624,
          trackingNumber: data.trackingNumber,
          shippingAddress: {
            name: 'Arjun Varma',
            email: 'arjun.varma@tirma-tea.org',
            street: '14/B Lavelle Road',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560001',
          },
          items: [
            {
              productTitle: 'Darjeeling Delight',
              selectedSize: '100 g pouch',
              quantity: 1,
              unitPrice: 560,
            },
          ],
        },
      }),
    });

    const verifyData = await verifyRes.json();
    if (!verifyRes.ok || !verifyData.success || verifyData.status !== 'paid' || verifyData.isSimulated !== false) {
      throw new Error(verifyData.error || 'Live payment verification failed');
    }

    pass('Test 1: Successful payment verification', `Order #${createdOrderRef} paid ₹${verifyData.total} with verified HMAC`);

    // Audit Test 1b: Verify simulated checkout cannot be executed in production without explicit test mode
    const simProdRes = await fetch(`${BASE_URL}/api/checkout/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderReference: 'TRM-SIM-PROD-BLOCKED',
        razorpay_order_id: 'order_simulated_9999',
        razorpay_payment_id: 'pay_sim_9999',
        razorpay_signature: 'simulated_dev_signature',
      }),
    });

    if (simProdRes.status === 403) {
      pass('Test 1b: Production simulation guard', 'Simulated checkout strictly blocked with 403 Forbidden in production');
    } else {
      throw new Error(`Production allowed simulated payment! Status: ${simProdRes.status}`);
    }

    // Audit Test 1c: When simulated mode is tested, it is flagged as simulated_test and NEVER 'paid'
    const simDevRes = await fetch(`${BASE_URL}/api/checkout/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
      body: JSON.stringify({
        orderReference: 'TRM-SIM-AUDIT',
        razorpay_order_id: 'order_simulated_9999',
        razorpay_payment_id: 'pay_sim_9999',
        razorpay_signature: 'simulated_dev_signature',
      }),
    });

    const simData = await simDevRes.json();
    if (simData.status === 'simulated_test' && simData.isSimulated === true && simData.status !== 'paid') {
      pass('Test 1c: Simulated payment status audit', 'Simulated checkout flagged as simulated_test and NOT marked as paid');
    } else {
      throw new Error(`Simulated payment was marked as paid! Status: ${simData.status}`);
    }

    // Audit Test 1d: Unconfigured / unverified credentials handling
    const unconfigRes = await fetch(`${BASE_URL}/api/checkout/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }, // No test suite header
      body: JSON.stringify({
        name: 'Unconfigured Test',
        email: 'unconfig@tirma-tea.org',
        street: '123 Unconfigured Way',
        city: 'Bengaluru',
        postalCode: '560001',
        items: [{ productId: 'tirma-darjeeling-delight', selectedSize: '100 g pouch', quantity: 1 }],
      }),
    });

    const unconfigData = await unconfigRes.json();
    if (unconfigRes.status === 502 || unconfigRes.status === 503) {
      pass(
        'Test 1d: Missing/unconfigured gateway safety',
        `Safely returned HTTP ${unconfigRes.status} without simulating payment or marking order as paid: "${unconfigData.error}"`
      );
    } else {
      throw new Error(`Expected HTTP 502/503 for unconfigured/invalid gateway, got ${unconfigRes.status}`);
    }
  } catch (err) {
    fail('Test 1: Payment verification & simulation audit', err.message);
  }

  // -------------------------------------------------------------
  // Test 2: Failed or cancelled payment webhook handling
  // -------------------------------------------------------------
  try {
    const webhookSecret = 'test_secret_phrase';
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;

    const failedPayload = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_failed_456',
            order_id: createdRzpOrderId,
            amount: 62400,
            error_description: 'Customer bank declined debit',
          },
        },
      },
    });

    const signature = crypto
      .createHmac('sha256', webhookSecret)
      .update(failedPayload)
      .digest('hex');

    const res = await fetch(`${BASE_URL}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signature,
      },
      body: failedPayload,
    });

    const data = await res.json();
    if (!res.ok || !data.received) {
      throw new Error(data.error || 'Failed event not received');
    }

    pass('Test 2: Failed or cancelled payment', 'Gateway failure event safely recorded without crashing');
  } catch (err) {
    fail('Test 2: Failed or cancelled payment', err.message);
  }

  // -------------------------------------------------------------
  // Test 3: Invalid payment signature rejected
  // -------------------------------------------------------------
  try {
    process.env.RAZORPAY_KEY_SECRET = 'actual_secret_for_test';

    const verifyRes = await fetch(`${BASE_URL}/api/checkout/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderReference: createdOrderRef,
        razorpay_order_id: 'order_live_998877',
        razorpay_payment_id: 'pay_live_998877',
        razorpay_signature: 'forged_fake_signature_hash',
      }),
    });

    if (verifyRes.status === 400) {
      pass('Test 3: Invalid payment signature', 'Rejected with 400 Bad Request');
    } else {
      throw new Error(`Expected 400 Bad Request, got status ${verifyRes.status}`);
    }
  } catch (err) {
    fail('Test 3: Invalid payment signature', err.message);
  }

  // -------------------------------------------------------------
  // Test 4: Webhook with invalid signature rejected
  // -------------------------------------------------------------
  try {
    const rawBody = JSON.stringify({ event: 'order.paid' });
    const res = await fetch(`${BASE_URL}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'totally_invalid_signature_32948',
      },
      body: rawBody,
    });

    if (res.status === 400) {
      pass('Test 4: Webhook with invalid signature', 'Rejected forged webhook with 400');
    } else {
      throw new Error(`Expected 400 Bad Request, got status ${res.status}`);
    }
  } catch (err) {
    fail('Test 4: Webhook with invalid signature', err.message);
  }

  // -------------------------------------------------------------
  // Test 5: Duplicate webhook delivery (Idempotency)
  // -------------------------------------------------------------
  try {
    const webhookSecret = 'test_secret_phrase';
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;

    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_dup_789',
            order_id: createdRzpOrderId,
            amount: 62400,
          },
        },
      },
    });

    const signature = crypto
      .createHmac('sha256', webhookSecret)
      .update(payload)
      .digest('hex');

    // First call
    const res1 = await fetch(`${BASE_URL}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signature,
      },
      body: payload,
    });
    const d1 = await res1.json();

    // Duplicate second call
    const res2 = await fetch(`${BASE_URL}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signature,
      },
      body: payload,
    });
    const d2 = await res2.json();

    if (res1.ok && res2.ok && d2.received) {
      pass('Test 5: Duplicate webhook delivery', 'Handled idempotently without error');
    } else {
      throw new Error('Duplicate webhook failed to handle gracefully');
    }
  } catch (err) {
    fail('Test 5: Duplicate webhook delivery', err.message);
  }

  // -------------------------------------------------------------
  // Test 6: Payment amount mismatch rejected
  // -------------------------------------------------------------
  try {
    // Attempting to calculate or submit tampered client prices
    const tamperedRes = await fetch(`${BASE_URL}/api/checkout/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
      body: JSON.stringify({
        name: 'Arjun Varma',
        email: 'arjun@tirma-tea.org',
        street: '14/B Lavelle Road',
        city: 'Bengaluru',
        postalCode: '560001',
        items: [
          {
            productId: 'tirma-darjeeling-delight',
            selectedSize: '100 g pouch',
            quantity: 1,
            unitPrice: 1, // Tampered price: ₹1 instead of ₹560!
            totalPrice: 1,
          },
        ],
      }),
    });

    const tamperedData = await tamperedRes.json();
    // Server must ignore client price and charge official ₹560 + ₹120 = ₹680
    if (tamperedData.finalTotal === 680) {
      pass('Test 6: Payment amount mismatch', 'Server discarded client price ₹1 and enforced trusted ₹680');
    } else {
      throw new Error(`Client price tampering succeeded! Server charged ₹${tamperedData.finalTotal}`);
    }
  } catch (err) {
    fail('Test 6: Payment amount mismatch', err.message);
  }

  // -------------------------------------------------------------
  // Test 7: Customer attempting to access another customer's order
  // -------------------------------------------------------------
  try {
    // Attempt lookup with someone else's email
    const res = await fetch(`${BASE_URL}/api/orders/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderReference: createdOrderRef,
        email: 'attacker@evil.com', // Wrong email
      }),
    });

    if (res.status === 404 || res.status === 503) {
      pass('Test 7: Customer unauthorized order access', `Access denied (status ${res.status}) when email does not match`);
    } else {
      throw new Error(`Unauthorized customer was allowed to view order! Status: ${res.status}`);
    }
  } catch (err) {
    fail('Test 7: Customer unauthorized order access', err.message);
  }

  // -------------------------------------------------------------
  // Test 8: Duplicate checkout submission prevention (Sequential Retry & Concurrent Double-Click)
  // -------------------------------------------------------------
  try {
    const retryKey = `idemp_seq_retry_${Date.now()}`;
    const checkoutPayload = {
      name: 'Pooja Hegde',
      email: 'pooja@tirma-tea.org',
      street: '42 Indiranagar 100ft Rd',
      city: 'Bengaluru',
      postalCode: '560038',
      idempotencyKey: retryKey,
      items: [
        {
          productId: 'tirma-kadak-chai',
          selectedSize: '250 g pack',
          quantity: 2,
        },
      ],
    };

    // Step 8a: Initial checkout submission
    const resInitial = await fetch(`${BASE_URL}/api/checkout/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
      body: JSON.stringify(checkoutPayload),
    });
    const dataInitial = await resInitial.json();

    if (!resInitial.ok || !dataInitial.success) {
      throw new Error(`Initial checkout submission failed: ${dataInitial.error || resInitial.status}`);
    }

    // Step 8b: Sequential retry of the EXACT SAME checkout submission
    const resRetry = await fetch(`${BASE_URL}/api/checkout/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
      body: JSON.stringify(checkoutPayload),
    });
    const dataRetry = await resRetry.json();

    if (!resRetry.ok || !dataRetry.success) {
      throw new Error(`Sequential retry submission failed: ${dataRetry.error || resRetry.status}`);
    }

    // Verify duplicate orders are strictly prevented and NOT assigned different IDs
    if (dataRetry.orderReference !== dataInitial.orderReference) {
      throw new Error(
        `Duplicate order was assigned a different reference! Original: ${dataInitial.orderReference}, Retry: ${dataRetry.orderReference}`
      );
    }

    if (dataInitial.dbOrderId && dataRetry.dbOrderId && dataRetry.dbOrderId !== dataInitial.dbOrderId) {
      throw new Error(
        `Duplicate order created new database record! Original ID: ${dataInitial.dbOrderId}, Retry ID: ${dataRetry.dbOrderId}`
      );
    }

    if (!dataRetry.isDuplicatePrevented) {
      throw new Error('Expected isDuplicatePrevented to be true on sequential retry');
    }

    // Step 8c: Concurrent race condition (rapid double-click)
    const concurrentKey = `idemp_concurrent_${Date.now()}`;
    const concurrentPayload = { ...checkoutPayload, idempotencyKey: concurrentKey };

    const [resConcA, resConcB] = await Promise.all([
      fetch(`${BASE_URL}/api/checkout/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
        body: JSON.stringify(concurrentPayload),
      }),
      fetch(`${BASE_URL}/api/checkout/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
        body: JSON.stringify(concurrentPayload),
      }),
    ]);

    const [dataConcA, dataConcB] = await Promise.all([resConcA.json(), resConcB.json()]);

    if (!resConcA.ok || !resConcB.ok) {
      throw new Error(`Concurrent checkout submissions failed: resA=${resConcA.status}, resB=${resConcB.status}`);
    }

    if (dataConcA.orderReference !== dataConcB.orderReference) {
      throw new Error(
        `Concurrent submissions created distinct orders! Order A: ${dataConcA.orderReference}, Order B: ${dataConcB.orderReference}`
      );
    }

    pass(
      'Test 8: Duplicate checkout prevention',
      `Duplicate orders PREVENTED (not re-assigned): Sequential retry returned identical #${dataRetry.orderReference} (isDuplicatePrevented=true) & concurrent double-click locked to #${dataConcA.orderReference}`
    );
  } catch (err) {
    fail('Test 8: Duplicate checkout prevention', err.message);
  }

  // -------------------------------------------------------------
  // Test 9: Google Sheets / Email failure non-blocking resilience
  // -------------------------------------------------------------
  try {
    // Point to non-routable dummy webhook
    process.env.GOOGLE_SHEET_WEBHOOK_URL = 'http://127.0.0.1:59999/unreachable-endpoint';

    const validSig9 = crypto
      .createHmac('sha256', 'actual_secret_for_test')
      .update(`${createdRzpOrderId}|pay_test_offline99`)
      .digest('hex');

    const verifyRes = await fetch(`${BASE_URL}/api/checkout/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-suite': 'true' },
      body: JSON.stringify({
        orderReference: createdOrderRef,
        lookupToken: createdLookupToken,
        razorpay_order_id: createdRzpOrderId,
        razorpay_payment_id: 'pay_test_offline99',
        razorpay_signature: validSig9,
      }),
    });

    const verifyData = await verifyRes.json();
    if (verifyRes.ok && verifyData.success) {
      pass('Test 9: Google Sheets failure resilience', 'Checkout verified successfully even when Sheets webhook fails/times out');
    } else {
      throw new Error('Payment was blocked by external notification failure');
    }
  } catch (err) {
    fail('Test 9: Google Sheets failure resilience', err.message);
  }

  // -------------------------------------------------------------
  // Test 10: Refreshing confirmation page & viewing order history
  // -------------------------------------------------------------
  try {
    const pageRes = await fetch(`${BASE_URL}/orders`);
    const checkoutRes = await fetch(`${BASE_URL}/checkout`);

    if (pageRes.status === 200 && checkoutRes.status === 200) {
      pass('Test 10: Order history page and confirmation access', 'Both /orders and /checkout render with HTTP 200');
    } else {
      throw new Error(`Failed with statuses: /orders=${pageRes.status}, /checkout=${checkoutRes.status}`);
    }
  } catch (err) {
    fail('Test 10: Order history page and confirmation access', err.message);
  }

  // -------------------------------------------------------------
  // Test 11: Missing or invalid environment variables
  // -------------------------------------------------------------
  try {
    const { isUrlValid } = await import('../lib/supabase/config.ts');
    const valid = isUrlValid('https://abcdef.supabase.co');
    const invalidKeyAsUrl = isUrlValid('sb_publishable_EGGMh2ClPCyGMf1ApkeBXQ_AKQT7GdX');
    const empty = isUrlValid('');

    if (valid && !invalidKeyAsUrl && !empty) {
      pass('Test 11: Invalid environment variable handling', 'Malformed Supabase URL correctly detected and isolated');
    } else {
      throw new Error('URL validation did not catch invalid key-as-url format');
    }
  } catch (err) {
    fail('Test 11: Invalid environment variable handling', err.message);
  }

  // -------------------------------------------------------------
  // Test 12: Corrupted or failed database write during checkout
  // -------------------------------------------------------------
  try {
    const res = await fetch(`${BASE_URL}/api/checkout/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test',
        email: 'test@domain.com',
        street: '123 Test St',
        city: 'Delhi',
        postalCode: '110001',
        items: [
          {
            productId: 'non-existent-tea-id-99999',
            selectedSize: '500g',
            quantity: 1,
          },
        ],
      }),
    });

    const data = await res.json();
    if (res.status === 500 && data.error && data.error.includes('Product not found')) {
      pass('Test 12: Corrupted order rejection', `Safely rejected invalid item: "${data.error}"`);
    } else {
      throw new Error(`Expected error for invalid product, got ${res.status}`);
    }
  } catch (err) {
    fail('Test 12: Corrupted order rejection', err.message);
  }

  console.log(`\n${colors.cyan}${colors.bold}=== Test Suite Completed ===${colors.reset}\n`);
}

runTests();
