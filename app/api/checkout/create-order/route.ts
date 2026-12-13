import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import {
  checkoutDb, checkoutError, CheckoutError, checkoutResponse, field, getCheckoutSession,
  legacyReceiptToken, newCheckoutSession, rateLimit, readCheckoutBody, receiptToken, SESSION_COOKIE, sha256,
} from '@/lib/checkoutServer';
import { getStoreQuote } from '@/lib/storeQuote';
import { verifiedUserId } from '@/lib/customerAuth';
import { reconcileGatewayOrder, validProviderId } from '@/lib/paymentState';
import { getRazorpayClient, getRazorpayConfigStatus } from '@/lib/razorpay';

export function GET(req: NextRequest) {
  const response = checkoutResponse({ ready: true });
  if (!getCheckoutSession(req)) {
    response.cookies.set(SESSION_COOKIE, newCheckoutSession(), {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return response;
}

export async function POST(req: NextRequest) {
  try {
    const session = getCheckoutSession(req);
    if (!session) throw new CheckoutError(400, 'Restart checkout to establish your session.');
    const db = checkoutDb();
    await rateLimit(db, req, 'create-order', 30);
    const userId = await verifiedUserId(db, req);
    const config = getRazorpayConfigStatus();
    const razorpay = getRazorpayClient();
    if (!razorpay || !config.webhookSecretPresent || (config.mode !== 'test' && config.mode !== 'live')) {
      throw new CheckoutError(503, 'Online payments are not configured.');
    }

    const body = await readCheckoutBody(req);
    const requestKey = field(body.idempotencyKey, 36);
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestKey)) {
      throw new CheckoutError(400, 'Invalid checkout request key.');
    }

    const contact = {
      customer_name: field(body.name, 100),
      customer_email: field(body.email, 254).toLowerCase(),
      customer_phone: field(body.phone, 30) || null,
      shipping_address: field(body.street, 250),
      city: field(body.city, 80),
      state: field(body.state, 80),
      postal_code: field(body.postalCode, 6),
      packaging: body.packaging === 'gift' ? 'gift' : 'eco',
    };
    if (contact.customer_name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.customer_email)
        || contact.shipping_address.length < 5 || contact.city.length < 2
        || !contact.state || !/^[1-9]\d{5}$/.test(contact.postal_code)
        || (body.phone && (!contact.customer_phone || !/^\+?[\d ()-]{7,30}$/.test(contact.customer_phone)))) {
      throw new CheckoutError(400, 'Enter a valid Indian delivery address and contact details.');
    }

    const sessionHash = sha256(session);
    const fingerprint = sha256(JSON.stringify([contact, body.items, body.discountCode, body.expectedAmount, config.mode, userId]));
    const { data: existing, error: existingError } = await db.from('orders').select('*')
      .eq('checkout_session_hash', sessionHash).eq('checkout_request_key', requestKey).maybeSingle();
    if (existingError) throw existingError;
    const quote = existing ? null : await getStoreQuote(db, body.items, field(body.discountCode, 50));
    const totals = quote ? {
      subtotal: quote.subtotal,
      discount_code: quote.discountCode,
      discount_amount: quote.discountAmount,
      shipping_fee: quote.shippingFee,
      total_amount: quote.finalTotal,
    } : {};
    if (quote && body.expectedAmount !== Math.round(quote.finalTotal * 100)) {
      return checkoutResponse({ code: 'quote_changed', amount: Math.round(quote.finalTotal * 100), total: quote.finalTotal,
        subtotal: quote.subtotal, discountAmount: quote.discountAmount, shipping: quote.shippingFee }, 409);
    }
    const reference = `TRM-${randomUUID().replaceAll('-', '')}`;
    const { data: reserved, error } = existing ? { data: { created: false, order: existing }, error: null } :
      await db.rpc('checkout_reserve_catalog_order', {
      p_order: {
        ...contact, ...totals, order_reference: reference, checkout_session_hash: sessionHash, verified_user_id: userId,
        checkout_request_key: requestKey, checkout_fingerprint: fingerprint, checkout_mode: config.mode,
        receipt_token_hash: sha256(receiptToken(reference, session)),
      },
      p_items: body.items,
    });
    if (error?.code === '22023' || error?.code === '40001') throw new CheckoutError(409, error.message);
    if (error || !reserved?.order) throw error || new Error('Missing reservation');
    const order = reserved.order;
    if (order.checkout_fingerprint !== fingerprint) {
      throw new CheckoutError(409, 'This checkout attempt was already used for a different bag or address.');
    }
    if (order.payment_status === 'expired' || (order.payment_status === 'pending' && Date.parse(order.inventory_expires_at) <= Date.now())) {
      return checkoutResponse({ code: 'checkout_expired', error: 'This checkout expired. Review your bag and try again.' }, 409);
    }
    if (order.payment_status === 'failed') {
      return checkoutResponse({ code: 'checkout_failed', error: 'The previous payment failed. Review your bag and try again.' }, 409);
    }
    const amount = Math.round(Number(order.total_amount) * 100);
    const currentToken = receiptToken(order.order_reference, session);
    const lookupToken = order.receipt_token_hash === sha256(currentToken) ? currentToken
      : legacyReceiptToken(order.order_reference, session);
    if (order.receipt_token_hash !== sha256(lookupToken)) {
      throw new CheckoutError(409, 'This receipt is no longer available. Contact support.');
    }
    let gatewayOrderId: string;
    const { data: payment, error: paymentError } = await db.from('payments').select('gateway_order_id')
        .eq('order_id', order.id).eq('gateway', 'razorpay').maybeSingle();
      if (paymentError) throw paymentError;
      if (payment?.gateway_order_id) {
        gatewayOrderId = payment.gateway_order_id;
      } else {
        const matches = await razorpay.orders.all({ receipt: order.order_reference });
        const candidates = matches.items.filter((item) => item.receipt === order.order_reference);
        if (candidates.length > 1) {
          throw new CheckoutError(409, 'This order is still being reconciled. Retry shortly or contact support.');
        }
        let gatewayOrder = candidates[0];
        if (!gatewayOrder) {
          const { data: claimed, error: claimError } = await db.rpc('checkout_claim_gateway_creation', { p_id: order.id });
          if (claimError) throw claimError;
          if (!claimed) throw new CheckoutError(409, 'This order is being prepared. Retry shortly.');
          gatewayOrder = await razorpay.orders.create({ amount, currency: 'INR', receipt: order.order_reference });
        }
        if (!validProviderId(gatewayOrder.id, 'order') || Number(gatewayOrder.amount) !== amount
            || gatewayOrder.currency !== 'INR' || gatewayOrder.receipt !== order.order_reference) {
          throw new Error('Unexpected provider order');
        }
        gatewayOrderId = gatewayOrder.id;
    }
    const { error: attachError } = await db.rpc('checkout_attach_gateway', {
      p_order_id: order.id, p_gateway_order_id: gatewayOrderId,
    });
    if (attachError) throw attachError;
    const status = order.payment_status === 'pending' ? (reserved.created ? 'ready'
      : await reconcileGatewayOrder(db, razorpay, gatewayOrderId, amount, config.mode)) : order.payment_status;
    return checkoutResponse({
      success: true, orderReference: order.order_reference, lookupToken, razorpayOrderId: gatewayOrderId,
      amount, currency: 'INR', keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim(),
      status, finalTotal: Number(order.total_amount), trackingNumber: order.tracking_number,
      testMode: config.mode === 'test',
    });
  } catch (error) {
    return checkoutError(error);
  }
}
