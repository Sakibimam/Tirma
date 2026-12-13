import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, checkoutResponse, field, rateLimit, readCheckoutBody } from '@/lib/checkoutServer';
import { getStoreQuote } from '@/lib/storeQuote';

export async function POST(req: NextRequest) {
  try {
    const db = checkoutDb();
    await rateLimit(db, req, 'quote', 60);
    const { items, code } = await readCheckoutBody(req);
    return checkoutResponse(await getStoreQuote(db, items, field(code, 50)));
  } catch (error) {
    return checkoutError(error);
  }
}
