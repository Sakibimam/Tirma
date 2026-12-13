import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, checkoutResponse, ownedOrder, rateLimit, readCheckoutBody } from '@/lib/checkoutServer';
import { orderView } from '@/lib/orderView';

export async function POST(req: NextRequest) {
  try {
    const db = checkoutDb();
    await rateLimit(db, req, 'order-lookup', 30);
    const { orderReference, lookupToken } = await readCheckoutBody(req);
    const order = await ownedOrder(db, orderReference, lookupToken);
    const { data: items, error } = await db.from('order_items')
      .select('product_id,product_name,selected_size,quantity,unit_price').eq('order_id', order.id);
    if (error) throw error;
    return checkoutResponse({ success: true, order: orderView(order, items ?? []) });
  } catch (error) {
    return checkoutError(error);
  }
}
