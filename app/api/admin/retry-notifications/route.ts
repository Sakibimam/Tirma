import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { dispatchOrderNotification } from '@/lib/notifications/notifyOrder';

/**
 * Admin route to retry unsynced order notifications.
 * Protected by secret verification.
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization') || '';
    const secretHeader = req.headers.get('x-admin-secret') || '';
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    const adminKey = process.env.ADMIN_API_KEY || serviceKey;

    const providedKey = secretHeader || authHeader.replace(/^Bearer\s+/i, '');

    if (!adminKey || !providedKey || providedKey !== adminKey) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ error: 'Database unconfigured' }, { status: 503 });
    }

    // Find orders that are PAID but NOT SYNCED
    const { data: unsyncedOrders, error } = await supabase
      .from('orders')
      .select('*, order_items(*)')
      .eq('payment_status', 'paid')
      .eq('sheet_synced', false);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!unsyncedOrders || unsyncedOrders.length === 0) {
      return NextResponse.json({ message: 'All paid orders are already synced.', retried: 0 });
    }

    let retryCount = 0;
    for (const order of unsyncedOrders) {
      const itemsList = (order.order_items || []).map((i: any) => ({
        title: i.product_name,
        size: i.selected_size,
        quantity: i.quantity,
        unitPrice: Number(i.unit_price),
        total: Number(i.unit_price) * i.quantity,
      }));

      await dispatchOrderNotification({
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
        items: itemsList,
        subtotal: Number(order.subtotal || order.total_amount),
        discountAmount: Number(order.discount_amount || 0),
        shippingFee: Number(order.shipping_fee || 0),
        finalTotal: Number(order.total_amount),
        paymentStatus: 'PAID',
        gatewayPaymentId: order.payment_gateway_id,
        trackingNumber: order.tracking_number,
        fulfillmentStatus: order.fulfillment_status,
      });

      retryCount++;
    }

    return NextResponse.json({
      success: true,
      message: `Triggered notification retry for ${retryCount} orders.`,
      retriedCount: retryCount,
    });
  } catch (err: any) {
    console.error('[RetryNotifications] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
