import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

function loadTypeScript(path, dependencies = {}, globals = {}) {
  const { outputText } = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, Buffer,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected module ${name}`);
      return dependencies[name];
    },
    ...globals,
  });
  return exports;
}

test('WhatsApp sends only the order summary and ignores failed, timed-out and unconfigured calls', async () => {
  const env = { CALLMEBOT_WHATSAPP_PHONE: '+12025550123', CALLMEBOT_WHATSAPP_API_KEY: 'test-key' };
  const calls = [];
  const timeouts = [];
  const { sendWhatsAppAlert } = loadTypeScript('../lib/notifications/notifyOrder.ts', { 'server-only': {}, '@/lib/checkoutServer': {} }, {
    process: { env }, URL, URLSearchParams,
    AbortSignal: { timeout(ms) {
      timeouts.push(ms);
      return calls.length === 2 ? AbortSignal.abort(new DOMException('Timed out', 'TimeoutError')) : new AbortController().signal;
    } },
    async fetch(url, { signal, redirect }) {
      calls.push({ url, redirect, aborted: signal.aborted });
      signal.throwIfAborted();
      if (calls.length === 1) return { ok: false, status: 503 };
      throw new Error('Network failure');
    },
  });
  const order = {
    orderReference: 'TRM-example', customerName: 'Name &\nCo', city: 'Bengaluru', total: 1250.5,
    itemCount: 3, testMode: true, shippingAddress: 'private', customerPhone: 'private', customerEmail: 'private',
  };
  for (let i = 0; i < 3; i++) await assert.doesNotReject(() => sendWhatsAppAlert(order));
  delete env.CALLMEBOT_WHATSAPP_API_KEY;
  await sendWhatsAppAlert(order);
  assert.deepEqual(timeouts, [3000, 3000, 3000]);
  assert.deepEqual(calls.map((call) => call.aborted), [false, false, true]);
  for (const { url, redirect } of calls) {
    assert.equal(url.origin + url.pathname, 'https://api.callmebot.com/whatsapp.php');
    assert.equal(url.searchParams.get('phone'), env.CALLMEBOT_WHATSAPP_PHONE);
    assert.equal(url.searchParams.get('apikey'), 'test-key');
    assert.equal(url.searchParams.get('text'), 'TEST – DO NOT SHIP: Tirma order TRM-example\nName & Co · Bengaluru\n₹1,250.5 · 3 packs');
    assert.equal(redirect, 'error');
  }
});

test('the notification worker attempts WhatsApp only after recording email delivery', async () => {
  const jobs = [{ channel: 'email' }, { channel: 'sheet' }];
  const actions = [];
  let acknowledgement;
  let appsScriptAck = true;
  const order = { orderReference: 'TRM-example' };
  const { POST } = loadTypeScript('../app/api/admin/retry-notifications/route.ts', {
    'node:crypto': crypto,
    '@/lib/checkoutServer': {
      checkoutDb: () => ({
        rpc: () => ({ data: jobs }),
        from: () => {
          let channel;
          const query = {
            update: () => query, select: () => query,
            eq: (field, value) => { if (field === 'channel') channel = value; return query; },
            maybeSingle: () => {
              actions.push(`record:${channel}`);
              return { data: channel === 'email' ? acknowledgement : { order_id: 1 } };
            },
          };
          return query;
        },
      }),
      checkoutResponse: (body) => body,
      checkoutError: (error) => { throw error; },
      sha256: (value) => crypto.createHash('sha256').update(value).digest('hex'),
    },
    '@/lib/notifications/notifyOrder': {
      notificationConfig: () => ({}),
      dispatchOrderNotification: (_, job) => {
        actions.push(`send:${job.channel}`);
        return appsScriptAck || job.channel === 'sheet' ? order : null;
      },
      sendWhatsAppAlert: (value) => { assert.equal(value, order); actions.push('whatsapp'); },
    },
  }, { process: { env: { RAZORPAY_MODE: 'live', ADMIN_API_KEY: 'x'.repeat(32) } } });
  const request = { headers: new Headers({ Authorization: `Bearer ${'x'.repeat(32)}` }) };

  appsScriptAck = false;
  assert.equal((await POST(request)).pendingRetry, 1);
  assert.equal(actions.includes('record:email'), false);
  assert.equal(actions.includes('whatsapp'), false);

  actions.length = 0;
  appsScriptAck = true;
  assert.equal((await POST(request)).pendingRetry, 1);
  assert.equal(actions.includes('whatsapp'), false);

  actions.length = 0;
  acknowledgement = { order_id: 1 };
  assert.equal((await POST(request)).delivered, 2);
  assert.equal(actions.filter((action) => action === 'whatsapp').length, 1);
  assert.ok(actions.indexOf('send:email') < actions.indexOf('record:email'));
  assert.ok(actions.indexOf('record:email') < actions.indexOf('whatsapp'));
});

const catalogue = loadTypeScript('../lib/teaData.ts');
const { calculateAuthoritativeOrder } = loadTypeScript('../lib/pricing.ts', { '@/lib/teaData': catalogue });
const tea = catalogue.productsData.find((product) => product.inStock && product.packageSizes.length > 1);
const line = { productId: tea.id, selectedSize: tea.packageSizes[1].label, quantity: 1 };

test('checkout prices the actual pack and applies discount before shipping', () => {
  const priced = calculateAuthoritativeOrder([{ ...line, unitPrice: 1 }], 'TIRMA10');
  const expected = tea.packageSizes[1].price;
  assert.equal(priced.subtotal, expected);
  assert.equal(priced.discountAmount, Math.round(expected / 10));
  const discounted = expected - priced.discountAmount;
  assert.equal(priced.shippingFee, discounted >= 1499 ? 0 : 120);
  assert.equal(priced.finalTotal, discounted + priced.shippingFee);
});

test('checkout rejects unknown sizes, unavailable products and invalid cart quantities', () => {
  const unavailable = catalogue.productsData.find((product) => product.isUpcoming);
  assert.throws(() => calculateAuthoritativeOrder([{ ...line, selectedSize: 'unknown' }]), /pack size/i);
  assert.throws(() => calculateAuthoritativeOrder([{ ...line, productId: unavailable.id }]), /unavailable/i);
  assert.throws(() => calculateAuthoritativeOrder([{ ...line, quantity: '1' }]), /packs at a time/i);
  assert.throws(() => calculateAuthoritativeOrder([{ ...line, quantity: 30 }, { ...line, quantity: 21 }]), /packs at a time/i);
});

const razorpay = loadTypeScript('../lib/razorpay.ts', {
  'server-only': {}, razorpay: {}, crypto: { default: crypto },
});

test('payment signatures bind the exact order and payment, and webhooks bind the raw body', () => {
  const secret = 'fixture-signing-secret';
  const sign = (data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
  const payment = {
    razorpay_order_id: 'order_Expected', razorpay_payment_id: 'pay_Expected',
    razorpay_signature: sign('order_Expected|pay_Expected'), secret,
  };
  assert.equal(razorpay.verifyPaymentSignature(payment), true);
  assert.equal(razorpay.verifyPaymentSignature({ ...payment, razorpay_order_id: 'order_Other' }), false);
  const rawBody = Buffer.from('{ "event": "payment.captured" }');
  const signature = sign(rawBody);
  assert.equal(razorpay.verifyWebhookSignature({ rawBody, signature, secret }), true);
  assert.equal(razorpay.verifyWebhookSignature({ rawBody: Buffer.from('{"event":"payment.captured"}'), signature, secret }), false);
});

test('checkout verification checks receipt ownership, stored order and provider evidence before writing', async () => {
  const fields = {
    orderReference: 'TRM-exact', lookupToken: 'receipt-fixture', razorpay_order_id: 'order_Expected',
    razorpay_payment_id: 'pay_Expected', razorpay_signature: 'b'.repeat(64),
  };
  let evidence = {
    order_id: fields.razorpay_order_id, id: fields.razorpay_payment_id, amount: 62000, currency: 'INR', status: 'authorized',
  };
  let fetches = 0;
  let updates = 0;
  class CheckoutError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }
  const response = (body, status = 200) => ({ body, status });
  const { POST } = loadTypeScript('../app/api/checkout/verify-payment/route.ts', {
    '@/lib/checkoutServer': {
      checkoutDb: () => ({
        from: () => {
          const query = { select: () => query, eq: () => query, maybeSingle: () => ({ data: { gateway_order_id: fields.razorpay_order_id } }) };
          return query;
        },
      }),
      checkoutError: (error) => response({ error: error.message }, error.status || 503),
      CheckoutError, checkoutResponse: response, rateLimit: () => {},
      readCheckoutBody: (body) => body,
      ownedOrder: (_db, reference, receipt) => {
        if (reference !== fields.orderReference || receipt !== fields.lookupToken) throw new CheckoutError(404, 'Not found');
        return { id: 1, order_reference: reference, checkout_mode: 'test', total_amount: 620 };
      },
    },
    '@/lib/paymentState': {
      validProviderId: (id, prefix) => typeof id === 'string' && id.startsWith(`${prefix}_`),
      applyPaymentEvidence: () => { updates++; return 'paid'; },
    },
    '@/lib/razorpay': {
      getRazorpayConfigStatus: () => ({ mode: 'test' }),
      getRazorpayClient: () => ({ payments: { fetch: () => { fetches++; return evidence; } } }),
      verifyPaymentSignature: ({ razorpay_signature }) => razorpay_signature === fields.razorpay_signature,
    },
  });
  assert.equal((await POST({ ...fields, lookupToken: undefined, email: 'customer@example.test' })).status, 404);
  assert.equal((await POST({ ...fields, razorpay_order_id: 'order_Other' })).status, 400);
  assert.equal((await POST({ ...fields, razorpay_signature: 'a'.repeat(64) })).status, 400);
  assert.equal(fetches, 0);
  assert.equal((await POST(fields)).status, 202);
  evidence = { ...evidence, status: 'captured', currency: 'USD' };
  assert.equal((await POST(fields)).status, 409);
  evidence = { ...evidence, currency: 'INR', amount: 620 };
  assert.equal((await POST(fields)).status, 409);
  assert.equal(updates, 0);
  evidence = { ...evidence, amount: 62000 };
  assert.equal((await POST(fields)).body.status, 'paid');
  assert.equal(updates, 1);
});

function notifications(settings) {
  const sent = [];
  const tabs = { 'Paid Orders': [], 'Notification Receipts': [] };
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name) => settings[name] }) },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName(name) {
          const rows = tabs[name];
          return {
            getLastRow: () => rows.length,
            getRange: () => ({
              createTextFinder: (key) => ({
                matchEntireCell() { return this; },
                matchCase() { return this; },
                findNext: () => rows.find((row) => row[0] === key),
              }),
            }),
            appendRow: (row) => rows.push(row),
          };
        },
      }),
      flush() {},
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, hasLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (value) => ({ setMimeType: () => value }) },
    MailApp: { sendEmail: (mail) => sent.push(mail) },
  });
  vm.runInContext(read('../google-apps-script/Code.gs'), context);
  return {
    sent, tabs,
    send: (body) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } })),
  };
}

test('notifications fail closed, use a fixed recipient and escape and deduplicate delivery', () => {
  const secret = 'example-secret-for-in-memory-test-only';
  const reference = `TRM-${'a'.repeat(32)}`;
  const message = {
    orderReference: reference, channel: 'email', deliveryKey: `${reference}:email`, secret,
    customerName: '<b>somebody</b>', items: 'Tea & cups', ownerEmail: 'different@example.test',
  };
  assert.equal(notifications({}).send(message).success, false);
  const script = notifications({ WEBHOOK_SECRET: secret, SPREADSHEET_ID: 'fixture', OWNER_NOTIFICATION_EMAIL: 'owner@example.test' });
  assert.equal(script.send({ ...message, secret: 'wrong' }).success, false);
  assert.equal(script.send(message).success, true);
  assert.equal(script.send(message).success, true);
  assert.equal(script.sent.length, 1);
  assert.equal(script.sent[0].to, 'owner@example.test');
  assert.match(script.sent[0].htmlBody, /&lt;b&gt;somebody&lt;\/b&gt;/);
  assert.match(script.sent[0].htmlBody, /Tea &amp; cups/);
  const sheetMessage = { ...message, channel: 'sheet', deliveryKey: `${reference}:sheet`, customerName: ' =example' };
  assert.equal(script.send(sheetMessage).success, true);
  assert.equal(script.send(sheetMessage).success, true);
  assert.equal(script.tabs['Paid Orders'].length, 1);
  assert.equal(script.tabs['Paid Orders'][0][4], "' =example");
});

test('customer confirmations use private receipt links and sandbox sends only to the owner', () => {
  const secret = 'example-secret-for-in-memory-test-only';
  const reference = `TRM-${'b'.repeat(32)}`;
  const script = notifications({ WEBHOOK_SECRET: secret, SPREADSHEET_ID: 'fixture', OWNER_NOTIFICATION_EMAIL: 'owner@example.test' });
  const message = {
    secret, orderReference: reference, channel: 'customer_email', deliveryKey: `${reference}:customer_email`,
    customerEmail: 'customer@example.test', testMode: true,
    receiptLink: `https://store.example.test/orders#reference=${reference}&receipt=${'c'.repeat(43)}`,
  };
  assert.equal(script.send({ ...message, receiptLink: 'javascript:alert(1)' }).success, false);
  assert.equal(script.send(message).success, true);
  assert.equal(script.send(message).success, true);
  assert.equal(script.sent.length, 1);
  assert.equal(script.sent[0].to, 'owner@example.test');
  assert.match(script.sent[0].htmlBody, /\/orders#reference=.*&amp;receipt=/);
  const real = notifications({ WEBHOOK_SECRET: secret, SPREADSHEET_ID: 'fixture', OWNER_NOTIFICATION_EMAIL: 'owner@example.test' });
  assert.equal(real.send({ ...message, testMode: false }).success, true);
  assert.equal(real.sent[0].to, 'customer@example.test');
});

test('account order history filters by the bearer identity verified by Supabase', async () => {
  class CheckoutError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }
  const token = 'verified-fixture-token';
  const queries = [];
  const query = {
    select: () => query,
    eq: (...args) => { queries.push(args); return query; },
    order: () => query,
    limit: () => ({ data: [{ id: 'my-order', order_items: [] }] }),
  };
  const db = {
    auth: { getUser: (value) => value === token ? { data: { user: { id: 'verified-user-id' } } } : { error: true } },
    from: (name) => { assert.equal(name, 'orders'); return query; },
  };
  const checkout = { CheckoutError };
  const auth = loadTypeScript('../lib/customerAuth.ts', { 'server-only': {}, '@/lib/checkoutServer': checkout });
  const { POST } = loadTypeScript('../app/api/orders/user/route.ts', {
    '@/lib/checkoutServer': {
      ...checkout, checkoutDb: () => db, rateLimit: async () => {},
      checkoutResponse: (body) => ({ body }), checkoutError: (error) => ({ status: error.status }),
    },
    '@/lib/customerAuth': auth,
    '@/lib/orderView': { orderView: ({ id }) => id },
  });
  const request = (bearer) => ({ headers: new Headers({ Authorization: `Bearer ${bearer}` }), userId: 'untrusted-id' });
  assert.equal((await POST(request('invalid-fixture-token'))).status, 401);
  assert.equal(queries.length, 0);
  assert.equal((await POST(request(token))).body.orders[0], 'my-order');
  assert.deepEqual(queries, [['user_id', 'verified-user-id']]);
});

const container = process.env.TIRMA_TEST_POSTGRES_CONTAINER;
test('checkout SQL enforces role boundaries, quotes, inventory, promotions and payment state', { skip: !container }, () => {
  const result = spawnSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
    input: read('./test-checkout.sql'), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
  assert.match(result.stdout, /ROLLBACK/);
});

const origin = process.env.TIRMA_TEST_BASE_URL;
test('production routes fail closed without configured services or an authenticated admin', { skip: !origin }, async () => {
  const base = new URL(origin);
  assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Smoke tests require a local server.');
  const post = (path, body, headers = {}) => fetch(new URL(path, base), {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const session = await fetch(new URL('/api/checkout/create-order', base));
  const cookie = session.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=strict/i);
  assert.match(cookie, /Secure/i);
  assert.equal((await post('/api/checkout/create-order', {})).status, 400);
  assert.equal((await post('/api/checkout/create-order', {}, { Cookie: cookie.split(';')[0] })).status, 503);
  assert.equal((await post('/api/checkout/verify-payment', {})).status, 503);
  assert.equal((await post('/api/orders/lookup', {})).status, 503);
  assert.equal((await post('/api/orders/user', {})).status, 401);
  assert.equal((await post('/api/admin/retry-notifications', {})).status, 401);
  const checkout = await fetch(new URL('/checkout', base));
  assert.equal(checkout.status, 200);
  assert.equal(checkout.headers.get('x-frame-options'), 'DENY');
  assert.equal(checkout.headers.get('x-content-type-options'), 'nosniff');
  const csp = checkout.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /script-src [^;]*https:\/\/checkout\.razorpay\.com/);
  assert.match(csp, /frame-src https:\/\/\*\.razorpay\.com/);
  assert.match(csp, /connect-src [^;]*https:\/\/\*\.razorpay\.com/);
  assert.equal((await fetch(new URL('/orders', base))).status, 200);
});
