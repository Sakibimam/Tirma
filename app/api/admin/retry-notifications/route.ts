import { randomUUID, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { checkoutDb, checkoutError, CheckoutError, checkoutResponse, sha256 } from '@/lib/checkoutServer';
import { dispatchOrderNotification, notificationConfig, sendWhatsAppAlert } from '@/lib/notifications/notifyOrder';

export async function POST(req: NextRequest) {
  try {
    const key = process.env.ADMIN_API_KEY;
    const provided = req.headers.get('authorization')?.match(/^Bearer (\S{1,256})$/i)?.[1];
    if (!key || key.length < 32 || key.startsWith('replace_') || key === process.env.SUPABASE_SERVICE_ROLE_KEY
        || !provided || !timingSafeEqual(Buffer.from(sha256(provided)), Buffer.from(sha256(key)))) {
      throw new CheckoutError(401, 'Unauthorized.');
    }
    const db = checkoutDb();
    const { error: expireError } = await db.rpc('checkout_expire_reservations');
    if (expireError) throw expireError;
    const config = notificationConfig();
    const mode = process.env.RAZORPAY_MODE;
    if (!config || (mode !== 'test' && mode !== 'live')) throw new CheckoutError(503, 'Notifications are not configured.');
    const leaseId = randomUUID();
    const { data: jobs, error } = await db.rpc('checkout_claim_notifications', { p_lease_id: leaseId, p_mode: mode });
    if (error || !Array.isArray(jobs)) throw error || new Error('Missing notification jobs');
    const results = await Promise.allSettled(jobs.map(async (job) => {
      const order = await dispatchOrderNotification(db, job, mode, config);
      if (!order) return false;
      const { data, error: ackError } = await db.from('order_notification_outbox')
        .update({ snapshot_delivered_at: new Date().toISOString(), lease_id: null })
        .eq('order_id', job.order_id).eq('channel', job.channel).eq('lease_id', leaseId).select('order_id').maybeSingle();
      if (ackError) throw ackError;
      if (data && job.channel === 'email') await sendWhatsAppAlert(order);
      return Boolean(data);
    }));
    const delivered = results.filter((result) => result.status === 'fulfilled' && result.value).length;
    return checkoutResponse({ claimed: jobs.length, delivered, pendingRetry: jobs.length - delivered });
  } catch (error) {
    return checkoutError(error);
  }
}
