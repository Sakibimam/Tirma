import 'server-only';
import { CheckoutDb } from '@/lib/checkoutServer';

type Notification = { order_id: number; channel: 'sheet' | 'email' };

export function notificationConfig() {
  const url = process.env.GOOGLE_SHEET_WEBHOOK_URL?.trim();
  const secret = process.env.GOOGLE_SHEET_WEBHOOK_SECRET?.trim();
  if (!url || !secret || secret.length < 32 || secret.startsWith('your_')) return null;
  try {
    const target = new URL(url);
    return target.protocol === 'https:' && target.hostname === 'script.google.com'
      && !target.username && !target.password && target.port === ''
      && /^\/macros\/s\/[\w-]+\/exec$/.test(target.pathname) ? { target, secret } : null;
  } catch {
    return null;
  }
}

export async function dispatchOrderNotification(
  db: CheckoutDb, job: Notification, mode: 'test' | 'live', config: NonNullable<ReturnType<typeof notificationConfig>>,
) {
  const { data: order, error } = await db.from('orders').select(
    'order_reference,created_at,customer_name,customer_email,customer_phone,shipping_address,city,state,postal_code,packaging,total_amount,payment_status,checkout_mode',
  ).eq('id', job.order_id).maybeSingle();
  if (error) throw error;
  if (!order || order.payment_status !== 'paid' || order.checkout_mode !== mode) return false;

  const { data: items, error: itemsError } = await db.from('order_items')
    .select('product_name,selected_size,quantity,unit_price').eq('order_id', job.order_id);
  if (itemsError || !items?.length) throw itemsError || new Error('Missing notification items');
  const deliveryKey = `${order.order_reference}:${job.channel}`;
  const response = await fetch(config.target, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      secret: config.secret, channel: job.channel, deliveryKey,
      orderReference: order.order_reference, createdAt: order.created_at, testMode: mode === 'test',
      customerName: order.customer_name, customerEmail: order.customer_email, customerPhone: order.customer_phone,
      shippingAddress: order.shipping_address, city: order.city, state: order.state, postalCode: order.postal_code,
      packaging: order.packaging, total: Number(order.total_amount),
      items: items.map((item) => `${item.product_name} (${item.selected_size}) × ${item.quantity}`).join('\n'),
    }),
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  });
  if (!response.ok) return false;
  const ack = await response.json();
  return ack?.success === true && ack.channel === job.channel && ack.deliveryKey === deliveryKey;
}
