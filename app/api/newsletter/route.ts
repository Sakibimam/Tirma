import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, CheckoutError, checkoutResponse, field, rateLimit, readCheckoutBody } from '@/lib/checkoutServer';

export async function POST(req: NextRequest) {
  try {
    const db = checkoutDb();
    await rateLimit(db, req, 'newsletter', 8);
    const body = await readCheckoutBody(req);
    const email = field(body.email, 254).toLowerCase();
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
      throw new CheckoutError(400, 'Enter a valid email address.');
    }
    const { error } = await db.from('newsletter_subscribers').upsert({ email }, { onConflict: 'email', ignoreDuplicates: true });
    if (error) throw error;
    return checkoutResponse({ success: true });
  } catch (error) {
    return checkoutError(error);
  }
}
