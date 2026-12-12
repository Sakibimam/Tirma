import 'server-only';
import { CheckoutDb } from '@/lib/checkoutServer';
import { getRazorpayClient } from '@/lib/razorpay';

type Evidence = {
  kind: 'captured' | 'refund' | 'failed';
  orderId: string;
  paymentId: string;
  amount?: number;
  currency?: string;
  refunded?: number;
  eventId?: string;
  mode: 'test' | 'live';
};

export async function applyPaymentEvidence(db: CheckoutDb, evidence: Evidence) {
  const { data, error } = await db.rpc('checkout_apply_payment', {
    p_event_id: evidence.eventId ?? null,
    p_kind: evidence.kind,
    p_gateway_order_id: evidence.orderId,
    p_gateway_payment_id: evidence.paymentId,
    p_amount: evidence.amount ?? null,
    p_currency: evidence.currency ?? null,
    p_refunded: evidence.refunded ?? 0,
    p_mode: evidence.mode,
  });
  if (error || typeof data !== 'string') throw error || new Error('Missing payment status');
  return data;
}

export function validProviderId(value: unknown, prefix: 'order' | 'pay'): value is string {
  return typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9]{1,80}$`).test(value);
}

export async function reconcileGatewayOrder(
  db: CheckoutDb, gateway: NonNullable<ReturnType<typeof getRazorpayClient>>,
  orderId: string, amount: number, mode: Evidence['mode'],
) {
  const order = await gateway.orders.fetch(orderId);
  if (order.id !== orderId || Number(order.amount) !== amount || order.currency !== 'INR') {
    throw new Error('Unexpected provider order');
  }
  if (order.status === 'created') return 'ready';
  const { items } = await gateway.orders.fetchPayments(orderId);
  const payment = items.find((item) => item.status === 'captured' || item.status === 'refunded');
  if (payment) {
    if (!validProviderId(payment.id, 'pay') || payment.order_id !== orderId || payment.currency !== 'INR' || Number(payment.amount) !== amount) {
      throw new Error('Unexpected provider payment');
    }
    return applyPaymentEvidence(db, {
      kind: payment.status === 'refunded' ? 'refund' : 'captured', mode,
      orderId, paymentId: payment.id, amount, currency: payment.currency,
      refunded: payment.status === 'refunded' ? amount : payment.amount_refunded ?? 0,
    });
  }
  return order.status === 'attempted' && items.length > 0 && items.every((item) => item.status === 'failed')
    ? 'ready' : 'pending';
}
