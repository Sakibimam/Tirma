import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, checkoutResponse, ownedOrder, rateLimit, readCheckoutBody } from '@/lib/checkoutServer';

export async function POST(req: NextRequest) {
  try {
    const db = checkoutDb();
    await rateLimit(db, req, 'order-lookup', 30);
    const { orderReference, lookupToken } = await readCheckoutBody(req);
    const order = await ownedOrder(db, orderReference, lookupToken);
    const { data: items, error } = await db.from('order_items')
      .select('product_id,product_name,selected_size,quantity,unit_price').eq('order_id', order.id);
    if (error) throw error;
    const fulfillmentLabels: Record<string, string> = {
      packed: 'Packed at source', in_transit: 'In transit', delivered: 'Delivered',
    };
    const status = order.payment_status === 'refunded' ? 'Refunded' : order.payment_status === 'paid'
      ? fulfillmentLabels[order.fulfillment_status] ?? 'Order placed' : 'Pending payment';
    return checkoutResponse({
      success: true,
      order: {
        id: String(order.id), orderNumber: order.order_reference, date: new Date(order.created_at).toLocaleDateString('en-IN'),
        status, paymentStatus: order.payment_status, total: Number(order.total_amount),
        trackingNumber: order.tracking_number,
        shippingAddress: {
          name: order.customer_name, street: order.shipping_address, city: order.city,
          postalCode: order.postal_code, country: 'India',
        },
        items: (items ?? []).map((item) => ({
          productId: item.product_id, productTitle: item.product_name, selectedSize: item.selected_size,
          quantity: item.quantity, unitPrice: Number(item.unit_price),
        })),
      },
    });
  } catch (error) {
    return checkoutError(error);
  }
}
