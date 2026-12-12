import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

function loadTypeScript(path, dependencies = {}) {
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
  });
  return exports;
}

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

const container = process.env.TIRMA_TEST_POSTGRES_CONTAINER;
test('checkout SQL enforces role boundaries and atomic monotonic payment state', { skip: !container }, () => {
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
  assert.equal((await fetch(new URL('/checkout', base))).status, 200);
  assert.equal((await fetch(new URL('/orders', base))).status, 200);
});
