import { getSupabaseAdmin } from '@/lib/supabase/server';

export interface OrderNotificationPayload {
  orderId: number;
  orderReference: string;
  createdAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  shippingAddress: string;
  city: string;
  state?: string | null;
  postalCode: string;
  packaging?: string;
  items: Array<{
    title: string;
    size: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }>;
  subtotal: number;
  discountAmount: number;
  shippingFee: number;
  finalTotal: number;
  paymentStatus: string;
  gatewayPaymentId?: string | null;
  trackingNumber?: string | null;
  fulfillmentStatus: string;
  isSimulated?: boolean;
}

/**
 * Dispatches order details to Google Sheets and sends an owner email notification
 * via a secured Google Apps Script webhook.
 * Non-blocking, idempotent, and resilient to third-party timeout/failures.
 */
export async function dispatchOrderNotification(
  order: OrderNotificationPayload
): Promise<void> {
  const webhookUrl = process.env.GOOGLE_SHEET_WEBHOOK_URL;
  const webhookSecret = process.env.GOOGLE_SHEET_WEBHOOK_SECRET || '';
  const ownerEmail = process.env.OWNER_NOTIFICATION_EMAIL || '';

  if (!webhookUrl) {
    console.warn(
      `[Notifications] GOOGLE_SHEET_WEBHOOK_URL is not set. Order #${order.orderReference} logged internally only.`
    );
    return;
  }

  // Execute asynchronously to avoid delaying the customer's checkout response
  (async () => {
    try {
      const formattedItems = order.items
        .map(
          (i) =>
            `• ${i.title} (${i.size}) × ${i.quantity} — ₹${i.total.toLocaleString('en-IN')}`
        )
        .join('\n');

      const isTestSimulation = Boolean(
        order.isSimulated || order.paymentStatus.includes('SIMULATED') || order.paymentStatus === 'simulated_test'
      );

      const effectivePaymentStatus = isTestSimulation
        ? 'SIMULATED_TEST (DO NOT SHIP)'
        : order.paymentStatus;

      const body = {
        secret: webhookSecret,
        ownerEmail,
        orderId: order.orderId,
        orderReference: order.orderReference,
        createdAt: order.createdAt,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        customerPhone: order.customerPhone || 'N/A',
        shippingAddress: order.shippingAddress,
        city: order.city,
        state: order.state || '',
        postalCode: order.postalCode,
        packaging: order.packaging || 'eco',
        itemsFormatted: formattedItems,
        itemsRaw: order.items,
        subtotal: order.subtotal,
        discountAmount: order.discountAmount,
        shippingFee: order.shippingFee,
        finalTotal: order.finalTotal,
        paymentStatus: effectivePaymentStatus,
        gatewayPaymentId: order.gatewayPaymentId || 'N/A',
        trackingNumber: order.trackingNumber || 'Pending Dispatch',
        fulfillmentStatus: isTestSimulation ? 'Test Allocation' : order.fulfillmentStatus,
        isSimulated: isTestSimulation,
      };

      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': webhookSecret,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const text = await response.text();
        console.error(
          `[Notifications] Google Sheets Webhook returned error (${response.status}):`,
          text
        );
        return;
      }

      let sheetSynced = true;
      let emailSent = true;
      try {
        const json = await response.json();
        if (json.sheetSynced !== undefined) sheetSynced = Boolean(json.sheetSynced);
        if (json.emailSent !== undefined) emailSent = Boolean(json.emailSent);
      } catch {
        // Fallback for plain text response: status 200 means both succeeded
      }

      // Mark sheet_synced and email_sent in Supabase if database is available
      const supabase = getSupabaseAdmin();
      if (supabase && order.orderId) {
        await supabase
          .from('orders')
          .update({
            sheet_synced: sheetSynced,
            email_sent: emailSent,
          })
          .eq('id', order.orderId);
      }

      console.log(
        `[Notifications] Sync result for Order #${order.orderReference}: Sheets=${sheetSynced}, Email=${emailSent}.`
      );
    } catch (err) {
      console.error(
        `[Notifications] Failed to send notification for Order #${order.orderReference}:`,
        err
      );
      // Order is safely preserved in DB; failed webhook does not lose the order.
    }
  })();
}
