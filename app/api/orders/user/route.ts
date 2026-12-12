import { checkoutResponse } from '@/lib/checkoutServer';

export function POST() {
  return checkoutResponse({ error: 'Account order history is unavailable. Use your order reference and receipt code.' }, 401);
}
