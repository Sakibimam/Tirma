import 'server-only';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';

export type CheckoutDb = NonNullable<ReturnType<typeof getSupabaseAdmin>>;
export const SESSION_COOKIE = 'tirma_checkout';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const RECEIPT_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export class CheckoutError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function checkoutError(error: unknown) {
  return checkoutResponse(
    { error: error instanceof CheckoutError ? error.message : 'Checkout is temporarily unavailable. Please try again.' },
    error instanceof CheckoutError ? error.status : 503,
  );
}

export function checkoutResponse(body: object, status = 200) {
  const response = NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (status === 429) response.headers.set('Retry-After', '60');
  return response;
}

export function checkoutDb() {
  const db = getSupabaseAdmin();
  if (!db) throw new CheckoutError(503, 'Order storage is unavailable.');
  return db;
}

export function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function signedToken(value: string) {
  const secret = process.env.CHECKOUT_TOKEN_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32 || secret.startsWith('replace_')) {
    throw new CheckoutError(503, 'Checkout is not configured.');
  }
  return createHmac('sha256', secret).update(value).digest('base64url');
}

export function getCheckoutSession(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  return token && TOKEN.test(token) ? token : null;
}

export function newCheckoutSession() {
  return randomBytes(32).toString('base64url');
}

export function receiptToken(reference: string, session: string) {
  return receiptTokenForSessionHash(reference, sha256(session));
}

export function legacyReceiptToken(reference: string, session: string) {
  return signedToken(`receipt:${reference}:${session}`);
}

export function receiptTokenForSessionHash(reference: string, sessionHash: string) {
  return signedToken(`receipt-v2:${reference}:${sessionHash}`);
}

export async function readLimitedBody(req: NextRequest, limit = 24_000) {
  const reader = req.body?.getReader();
  if (!reader) throw new CheckoutError(400, 'Expected a request body.');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      throw new CheckoutError(413, 'Request is too large.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function readCheckoutBody(req: NextRequest): Promise<Record<string, unknown>> {
  const raw = await readLimitedBody(req);
  try {
    const body: unknown = JSON.parse(raw.toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid JSON');
    return body as Record<string, unknown>;
  } catch {
    throw new CheckoutError(400, 'Expected a JSON object.');
  }
}

export function field(value: unknown, max: number) {
  return typeof value === 'string' && value.length <= max ? value.trim() : '';
}

export async function rateLimit(db: CheckoutDb, req: NextRequest, scope: string, limit: number) {
  const header = process.env.CHECKOUT_CLIENT_IP_HEADER || (process.env.VERCEL === '1' ? 'x-vercel-forwarded-for' : undefined);
  const address = header ? req.headers.get(header)?.trim() : undefined;
  const family = address && !address.includes('%') ? isIP(address) : 0;
  const client = family === 6 ? new URL(`http://[${address}]`).hostname : family === 4 ? address : 'unknown';
  const { data, error } = await db.rpc('checkout_take_rate_limit', {
    p_bucket: signedToken(`rate:${scope}:${client}`),
    p_limit: limit,
  });
  if (error) throw error;
  if (data !== true) throw new CheckoutError(429, 'Too many requests. Try again in a minute.');
}

export async function ownedOrder(db: CheckoutDb, reference: unknown, token: unknown) {
  if (typeof reference !== 'string' || reference.length > 60 || typeof token !== 'string' || !TOKEN.test(token)) {
    throw new CheckoutError(404, 'Order not found. Check the order reference and receipt code.');
  }
  const { data, error } = await db.from('orders').select(
    'id,order_reference,created_at,total_amount,payment_status,fulfillment_status,tracking_number,customer_name,shipping_address,city,state,postal_code,checkout_mode',
  ).eq('order_reference', reference).eq('receipt_token_hash', sha256(token))
    .gte('created_at', new Date(Date.now() - RECEIPT_LIFETIME_MS).toISOString()).maybeSingle();
  if (error) throw error;
  if (!data) throw new CheckoutError(404, 'Order not found. Check the order reference and receipt code.');
  return data;
}
