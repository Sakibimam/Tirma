import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, CheckoutError, checkoutResponse, readLimitedBody } from '@/lib/checkoutServer';
import { getRazorpayClient, getRazorpayConfigStatus, verifyWebhookSignature } from '@/lib/razorpay';
import { applyPaymentEvidence, validProviderId } from '@/lib/paymentState';

type PaymentEntity = {
  id?: unknown; order_id?: unknown; status?: unknown; amount?: unknown;
  currency?: unknown; amount_refunded?: unknown;
};

export async function POST(req: NextRequest) {
  try {
    if (!process.env.RAZORPAY_WEBHOOK_SECRET) throw new CheckoutError(503, 'Webhook verification is unavailable.');
    const signature = req.headers.get('x-razorpay-signature');
    const rawBody = await readLimitedBody(req, 128_000);
    if (!signature || !/^[a-f0-9]{64}$/.test(signature) || !verifyWebhookSignature({ rawBody, signature })) {
      throw new CheckoutError(400, 'Invalid webhook signature.');
    }
    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new CheckoutError(400, 'Invalid webhook JSON.');
    }
    const type = event?.event;
    if (!['payment.captured', 'order.paid', 'payment.failed', 'refund.processed'].includes(type)) {
      return checkoutResponse({ received: true });
    }
    const { mode } = getRazorpayConfigStatus();
    if (mode !== 'test' && mode !== 'live') throw new CheckoutError(503, 'Webhook verification is unavailable.');
    const eventId = req.headers.get('x-razorpay-event-id');
    if (!eventId || !/^[A-Za-z0-9_-]{1,100}$/.test(eventId)) {
      throw new CheckoutError(400, 'Invalid webhook event ID.');
    }
    let payment: PaymentEntity | undefined = event.payload?.payment?.entity;
    if (type === 'refund.processed') {
      const paymentId = event.payload?.refund?.entity?.payment_id;
      if (!validProviderId(paymentId, 'pay')) throw new CheckoutError(400, 'Missing refunded payment ID.');
      const razorpay = getRazorpayClient();
      if (!razorpay) throw new CheckoutError(503, 'Refund verification is unavailable.');
      const providerPayment = await razorpay.payments.fetch(paymentId);
      if (providerPayment.id !== paymentId || !providerPayment.amount_refunded) {
        throw new CheckoutError(503, 'Refund is not yet visible at the provider.');
      }
      payment = providerPayment;
    }
    if (!payment || !validProviderId(payment.order_id, 'order') || !validProviderId(payment.id, 'pay')) {
      throw new CheckoutError(400, 'Missing provider payment identifiers.');
    }
    const kind = type === 'payment.failed' ? 'failed' : type === 'refund.processed' ? 'refund' : 'captured';
    const amount = Number(payment.amount);
    const refunded = payment.amount_refunded ?? 0;
    if (kind !== 'failed' && ((payment.status !== 'captured' && (kind !== 'refund' || payment.status !== 'refunded'))
        || !Number.isSafeInteger(amount) || amount <= 0 || typeof payment.currency !== 'string'
        || typeof refunded !== 'number' || !Number.isSafeInteger(refunded))) {
      throw new CheckoutError(400, 'Invalid capture or refund evidence.');
    }
    const result = await applyPaymentEvidence(checkoutDb(), {
      kind, orderId: payment.order_id, paymentId: payment.id, eventId, mode,
      amount: kind === 'failed' ? undefined : amount,
      currency: typeof payment.currency === 'string' ? payment.currency : undefined,
      refunded: typeof refunded === 'number' ? refunded : undefined,
    });
    return checkoutResponse(result === 'mismatch' ? { received: true, reconciled: false } : { received: true });
  } catch (error) {
    return checkoutError(error);
  }
}
