import 'server-only';
import { CheckoutDb, receiptTokenForSessionHash } from '@/lib/checkoutServer';

type Notification = { order_id: number; channel: 'sheet' | 'email' | 'customer_email' };
type OrderAlert = {
  orderReference: string;
  customerName: string;
  total: number;
  itemCount: number;
  city: string;
  testMode: boolean;
};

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
    'order_reference,created_at,customer_name,customer_email,customer_phone,shipping_address,city,state,postal_code,packaging,total_amount,payment_status,checkout_mode,checkout_session_hash',
  ).eq('id', job.order_id).maybeSingle();
  if (error) throw error;
  if (!order || order.payment_status !== 'paid' || order.checkout_mode !== mode) return null;

  let receiptLink: string | undefined;
  if (job.channel === 'customer_email') {
    const base = process.env.STORE_PUBLIC_URL;
    if (!base || !order.checkout_session_hash) return null;
    const link = new URL('/orders', base);
    if (link.protocol !== 'https:' || link.username || link.password) return null;
    link.hash = new URLSearchParams({
      reference: order.order_reference,
      receipt: receiptTokenForSessionHash(order.order_reference, order.checkout_session_hash),
    }).toString();
    receiptLink = link.href;
  }

  const { data: items, error: itemsError } = await db.from('order_items')
    .select('product_name,selected_size,quantity,unit_price').eq('order_id', job.order_id);
  if (itemsError || !items?.length) throw itemsError || new Error('Missing notification items');
  const deliveryKey = `${order.order_reference}:${job.channel}`;
  const response = await fetch(config.target, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(job.channel === 'customer_email' ? {
      secret: config.secret, channel: job.channel, deliveryKey, orderReference: order.order_reference,
      customerEmail: order.customer_email, receiptLink, testMode: mode === 'test',
    } : {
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
  if (!response.ok) return null;
  const ack = await response.json();
  if (ack?.success !== true || ack.channel !== job.channel || ack.deliveryKey !== deliveryKey) return null;
  return {
    orderReference: order.order_reference,
    customerName: order.customer_name,
    total: Number(order.total_amount),
    itemCount: items.reduce((count, item) => count + Number(item.quantity), 0),
    city: order.city,
    testMode: mode === 'test',
  } satisfies OrderAlert;
}

export async function sendWhatsAppAlert(order: OrderAlert) {
  try {
    const phone = process.env.CALLMEBOT_WHATSAPP_PHONE?.trim();
    const key = process.env.CALLMEBOT_WHATSAPP_API_KEY?.trim();
    if (!phone || !/^\+[1-9]\d{7,14}$/.test(phone) || !key) return;

    const singleLine = (value: string) => value.replace(/\s+/g, ' ').trim();
    const target = new URL('https://api.callmebot.com/whatsapp.php');
    target.search = new URLSearchParams({
      phone,
      apikey: key,
      text: [
        `${order.testMode ? 'TEST – DO NOT SHIP' : 'Paid'}: Tirma order ${order.orderReference}`,
        `${singleLine(order.customerName)} · ${singleLine(order.city)}`,
        `₹${order.total.toLocaleString('en-IN', { maximumFractionDigits: 2 })} · ${order.itemCount} packs`,
      ].join('\n'),
    }).toString();
    await fetch(target, { signal: AbortSignal.timeout(3000), redirect: 'error', cache: 'no-store' });
  } catch {
    // Email is the reliable copy; this optional alert is not retried.
  }
}
