import 'server-only';
import { NextRequest } from 'next/server';
import { CheckoutDb, CheckoutError } from '@/lib/checkoutServer';

export async function verifiedUserId(db: CheckoutDb, req: NextRequest): Promise<string | null> {
  const authorization = req.headers.get('authorization');
  if (!authorization) return null;
  const token = /^Bearer ([A-Za-z0-9_.-]{16,4096})$/i.exec(authorization)?.[1];
  if (!token) throw new CheckoutError(401, 'Sign in again to continue.');
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user?.id) throw new CheckoutError(401, 'Sign in again to continue.');
  return data.user.id;
}
