import 'server-only';
import { CheckoutDb, CheckoutError } from '@/lib/checkoutServer';
import type { OrderCalculationResult } from '@/lib/pricing';

export type StoreQuote = OrderCalculationResult & { freeShippingThreshold: number };

export async function getStoreQuote(db: CheckoutDb, items: unknown, code: string): Promise<StoreQuote> {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50 || items.some((i) =>
    !i || typeof i.productId !== 'string' || i.productId.length > 100 ||
    typeof i.selectedSize !== 'string' || i.selectedSize.length > 100 ||
    !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 50)) {
    throw new CheckoutError(400, 'Order bag is empty or invalid.');
  }
  await db.rpc('checkout_expire_reservations').then(({ error }) => { if (error) throw error; });
  const { data, error } = await db.rpc('store_quote', {
    p_items: items.map(({ productId, selectedSize, quantity }) => ({ productId, selectedSize, quantity })),
    p_code: code,
  });
  if (error?.code === '22023') throw new CheckoutError(400, error.message);
  if (error || !data) throw error || new Error('Quote unavailable');
  return data;
}
