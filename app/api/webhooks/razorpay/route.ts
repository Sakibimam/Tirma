import { NextRequest, NextResponse } from 'next/server';
import { verifyWebhookSignature } from '@/lib/razorpay';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { dispatchOrderNotification } from '@/lib/notifications/notifyOrder';

// Concurrency lock for simultaneous incoming webhook events
const inFlightWebhooks = new Set<string>();

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature');

    if (!signature) {
      console.warn('[Webhook] Missing x-razorpay-signature header');
      return NextResponse.json({ error: 'Missing signature header' }, { status: 400 });
    }

    if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
      console.warn('[Webhook] RAZORPAY_WEBHOOK_SECRET is not configured on the server.');
      return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 503 });
    }

    // Verify webhook authenticity
    const isValid = verifyWebhookSignature({ rawBody, signature });
    if (!isValid) {
      console.warn('[Webhook] Invalid Razorpay webhook signature rejected.');
      return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 400 });
    }

    const event = JSON.parse(rawBody);
    const eventType = event.event;
    console.log(`[Webhook] Razorpay event received: ${eventType}`);

    const supabase = getSupabaseAdmin();

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const paymentEntity = event.payload?.payment?.entity;
      const razorpayOrderId = paymentEntity?.order_id;
      const razorpayPaymentId = paymentEntity?.id;
      const amountInRupees = paymentEntity?.amount ? paymentEntity.amount / 100 : 0;

      if (!razorpayOrderId) {
        return NextResponse.json({ received: true });
      }

      // Concurrency lock: Prevent simultaneous duplicate webhook executions
      const eventKey = `${razorpayOrderId}_${eventType}`;
      if (inFlightWebhooks.has(eventKey)) {
        console.log(`[Webhook] Duplicate concurrent delivery detected for ${eventKey}. Acknowledging.`);
        return NextResponse.json({ received: true, concurrentDuplicatePrevented: true });
      }
      inFlightWebhooks.add(eventKey);

      try {
        if (supabase) {
          // Find payment record
          const { data: paymentRecord } = await supabase
            .from('payments')
            .select('*, orders(*)')
            .eq('gateway_order_id', razorpayOrderId)
            .maybeSingle();

          if (paymentRecord && paymentRecord.orders) {
            const order = paymentRecord.orders;

            // 1. Amount Verification
            if (Number(order.total_amount) !== Number(amountInRupees)) {
              console.error(
                `[Webhook] Amount mismatch! Expected ₹${order.total_amount}, got ₹${amountInRupees}. Flagging order #${order.order_reference}.`
              );
              await supabase
                .from('payments')
                .update({
                  status: 'failed',
                  error_message: `Amount mismatch: Expected ${order.total_amount}, paid ${amountInRupees}`,
                })
                .eq('id', paymentRecord.id);

              return NextResponse.json({ error: 'Amount mismatch' }, { status: 400 });
            }

            // 2. Idempotency Check: Already paid and synced?
            if (order.payment_status === 'paid' && order.sheet_synced) {
              console.log(`[Webhook] Order #${order.order_reference} already processed and synced. Skipping duplicate.`);
              return NextResponse.json({ received: true, alreadyProcessed: true });
            }

            // 3. Atomic transition: Only the first execution to update payment_status to 'paid' proceeds to notify
            const { data: updatedRows } = await supabase
              .from('orders')
              .update({
                payment_status: 'paid',
                payment_gateway_id: razorpayPaymentId,
              })
              .eq('id', order.id)
              .neq('payment_status', 'paid')
              .select('id');

            await supabase
              .from('payments')
              .update({
                status: 'captured',
                gateway_payment_id: razorpayPaymentId,
              })
              .eq('id', paymentRecord.id);

            const isFirstPaymentTransition = Boolean(updatedRows && updatedRows.length > 0);

            // 4. Trigger Notifications if it's the first transition to paid, or if previously unsynced
            if (isFirstPaymentTransition || !order.sheet_synced) {
              const { data: items } = await supabase
                .from('order_items')
                .select('*')
                .eq('order_id', order.id);

              dispatchOrderNotification({
                orderId: order.id,
                orderReference: order.order_reference,
                createdAt: order.created_at,
                customerName: order.customer_name,
                customerEmail: order.customer_email,
                customerPhone: order.customer_phone,
                shippingAddress: order.shipping_address,
                city: order.city,
                state: order.state,
                postalCode: order.postal_code,
                packaging: order.packaging,
                items: (items || []).map((i: any) => ({
                  title: i.product_name,
                  size: i.selected_size,
                  quantity: i.quantity,
                  unitPrice: Number(i.unit_price),
                  total: Number(i.unit_price) * i.quantity,
                })),
                subtotal: Number(order.subtotal || order.total_amount),
                discountAmount: Number(order.discount_amount || 0),
                shippingFee: Number(order.shipping_fee || 0),
                finalTotal: Number(order.total_amount),
                paymentStatus: 'PAID',
                gatewayPaymentId: razorpayPaymentId,
                trackingNumber: order.tracking_number,
                fulfillmentStatus: order.fulfillment_status,
                isSimulated: false,
              });
            }
          }
        }
      } finally {
        inFlightWebhooks.delete(eventKey);
      }
    } else if (eventType === 'payment.failed') {
      const paymentEntity = event.payload?.payment?.entity;
      const razorpayOrderId = paymentEntity?.order_id;
      const errorDesc = paymentEntity?.error_description || 'Payment was declined or cancelled';

      if (razorpayOrderId && supabase) {
        await supabase
          .from('payments')
          .update({
            status: 'failed',
            error_message: errorDesc,
          })
          .eq('gateway_order_id', razorpayOrderId);

        await supabase
          .from('orders')
          .update({
            payment_status: 'failed',
          })
          .eq('payment_gateway_id', razorpayOrderId);
      }
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error('[Webhook] Error handling Razorpay webhook:', err);
    return NextResponse.json(
      { error: err.message || 'Webhook processing failed' },
      { status: 500 }
    );
  }
}
