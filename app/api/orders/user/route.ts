import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, CheckoutError, checkoutResponse, rateLimit } from '@/lib/checkoutServer';
import { verifiedUserId } from '@/lib/customerAuth';
import { orderView } from '@/lib/orderView';

export async function POST(req: NextRequest) {
  try {
    if (!req.headers.has('authorization')) throw new CheckoutError(401, 'Sign in to view your orders.');
    const db = checkoutDb();
    await rateLimit(db, req, 'account-orders', 30);
    const userId = await verifiedUserId(db, req);
    if (!userId) throw new CheckoutError(401, 'Sign in to view your orders.');
    const { data, error } = await db.from('orders')
      .select('id,order_reference,created_at,total_amount,payment_status,fulfillment_status,tracking_number,customer_name,shipping_address,city,postal_code,order_items(product_id,product_name,selected_size,quantity,unit_price)')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(30);
    if (error) throw error;
    return checkoutResponse({ orders: data.map((order) => orderView(order, order.order_items)) });
  } catch (error) {
    return checkoutError(error);
  }
}
