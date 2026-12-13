import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, CheckoutError, checkoutResponse, rateLimit, readLimitedBody } from '@/lib/checkoutServer';

export function GET() {
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Unsubscribe from Tirma</title><main><h1>Unsubscribe from Tirma</h1><form method="post"><button>Confirm unsubscribe</button></form></main></html>', {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

export async function POST(req: NextRequest) {
  try {
    const db = checkoutDb();
    await rateLimit(db, req, 'unsubscribe', 15);
    if (req.body) await readLimitedBody(req, 1024);
    const id = req.nextUrl.searchParams.get('id') ?? '';
    const token = req.nextUrl.searchParams.get('token') ?? '';
    const secret = process.env.NEWSLETTER_TOKEN_SECRET;
    if (!secret || Buffer.byteLength(secret) < 32 || secret.startsWith('replace_')) throw new CheckoutError(503, 'Unsubscribe is unavailable.');
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) || !/^[a-f0-9]{64}$/.test(token)) {
      throw new CheckoutError(400, 'Invalid unsubscribe link.');
    }
    const expected = createHmac('sha256', secret).update(`unsubscribe:${id}`).digest();
    if (!timingSafeEqual(Buffer.from(token, 'hex'), expected)) throw new CheckoutError(400, 'Invalid unsubscribe link.');
    const { error } = await db.from('newsletter_subscribers').update({ unsubscribed_at: new Date().toISOString() })
      .eq('id', id).is('unsubscribed_at', null);
    if (error) throw error;
    return checkoutResponse({ success: true, message: 'You are unsubscribed.' });
  } catch (error) {
    return checkoutError(error);
  }
}
