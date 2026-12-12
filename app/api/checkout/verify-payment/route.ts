import { NextRequest } from 'next/server';
import {
  checkoutDb, checkoutError, CheckoutError, checkoutResponse, ownedOrder, rateLimit, readCheckoutBody,
} from '@/lib/checkoutServer';
import { getRazorpayClient, getRazorpayConfigStatus, verifyPaymentSignature } from '@/lib/razorpay';
import { applyPaymentEvidence, validProviderId } from '@/lib/paymentState';

export async function POST(req: NextRequest) {
  try {
    const db = checkoutDb();
    await rateLimit(db, req, 'verify-payment', 40);
    const body = await readCheckoutBody(req);
    const order = await ownedOrder(db, body.orderReference, body.lookupToken);
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = body;
    const { data: mapping, error } = await db.from('payments').select('gateway_order_id')
      .eq('order_id', order.id).eq('gateway', 'razorpay').maybeSingle();
    if (error) throw error;
    if (!validProviderId(orderId, 'order') || orderId !== mapping?.gateway_order_id || !validProviderId(paymentId, 'pay')
        || typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)
        || !verifyPaymentSignature({ razorpay_order_id: mapping.gateway_order_id, razorpay_payment_id: paymentId, razorpay_signature: signature })) {
      throw new CheckoutError(400, 'Payment signature or order was not verified.');
    }

    const razorpay = getRazorpayClient();
    const { mode } = getRazorpayConfigStatus();
    if (!razorpay || (mode !== 'test' && mode !== 'live') || mode !== order.checkout_mode) {
      throw new CheckoutError(503, 'Payment verification is temporarily unavailable.');
    }
    const payment = await razorpay.payments.fetch(paymentId);
    const amount = Number(payment.amount);
    if (payment.id !== paymentId || payment.order_id !== orderId || payment.currency !== 'INR'
        || amount !== Math.round(Number(order.total_amount) * 100)) {
      throw new CheckoutError(409, 'The payment does not match this order. Contact support.');
    }
    if (payment.status !== 'captured' && payment.status !== 'refunded') {
      return checkoutResponse({ status: 'pending', orderReference: order.order_reference }, 202);
    }
    const status = await applyPaymentEvidence(db, {
      kind: payment.status === 'refunded' ? 'refund' : 'captured',
      orderId, paymentId, amount, currency: payment.currency, mode,
      refunded: payment.status === 'refunded' ? amount : payment.amount_refunded ?? 0,
    });
    if (status !== 'paid') {
      throw new CheckoutError(409, status === 'refunded' ? 'This order was refunded.' : 'Payment has not been confirmed.');
    }
    return checkoutResponse({
      success: true, status, orderReference: order.order_reference, total: Number(order.total_amount),
      trackingNumber: order.tracking_number,
    });
  } catch (error) {
    return checkoutError(error);
  }
}
