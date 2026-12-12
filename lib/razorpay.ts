import 'server-only';
import Razorpay from 'razorpay';
import crypto from 'crypto';

export type RazorpayMode = 'test' | 'live' | 'unconfigured' | 'mismatched';

export interface RazorpayConfigStatus {
  isConfigured: boolean;
  mode: RazorpayMode;
  keyIdPresent: boolean;
  keySecretPresent: boolean;
  webhookSecretPresent: boolean;
  error?: string;
}

/**
 * Validates Razorpay configuration and detects whether test or live mode is active.
 * Guarantees that placeholder credentials are not treated as active, and protects against
 * mixing test-mode and live-mode credentials.
 */
export function getRazorpayConfigStatus(): RazorpayConfigStatus {
  const keyId = (process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  const isPlaceholder = (val: string) =>
    !val ||
    val.includes('yourKey') ||
    val.includes('your_') ||
    val.includes('your-') ||
    val.includes('mock') ||
    val === 'rzp_test_yourKeyIdHere';

  const keyIdValid = Boolean(keyId && !isPlaceholder(keyId));
  const keySecretValid = Boolean(keySecret && !isPlaceholder(keySecret));
  const webhookValid = Boolean(webhookSecret && !isPlaceholder(webhookSecret));

  if (!keyIdValid || !keySecretValid) {
    return {
      isConfigured: false,
      mode: 'unconfigured',
      keyIdPresent: keyIdValid,
      keySecretPresent: keySecretValid,
      webhookSecretPresent: webhookValid,
      error: 'Razorpay API credentials (NEXT_PUBLIC_RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured.',
    };
  }

  const isTestKey = keyId.startsWith('rzp_test_');
  const isLiveKey = keyId.startsWith('rzp_live_');

  const expectedMode = process.env.RAZORPAY_MODE;
  if ((!isTestKey && !isLiveKey) || expectedMode !== (isTestKey ? 'test' : 'live')) {
    return {
      isConfigured: false,
      mode: 'mismatched',
      keyIdPresent: keyIdValid,
      keySecretPresent: keySecretValid,
      webhookSecretPresent: webhookValid,
      error: 'Razorpay Key ID must match the configured RAZORPAY_MODE.',
    };
  }

  return {
    isConfigured: true,
    mode: isTestKey ? 'test' : 'live',
    keyIdPresent: keyIdValid,
    keySecretPresent: keySecretValid,
    webhookSecretPresent: webhookValid,
  };
}

export function getRazorpayClient(): Razorpay | null {
  const status = getRazorpayConfigStatus();
  if (!status.isConfigured) {
    return null;
  }

  return new Razorpay({
    key_id: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID!.trim(),
    key_secret: process.env.RAZORPAY_KEY_SECRET!.trim(),
  });
}

/**
 * Cryptographic HMAC SHA256 payment signature verification.
 * Uses timingSafeEqual to protect against timing attacks.
 */
export function verifyPaymentSignature(params: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  secret?: string;
}): boolean {
  const keySecret = params.secret || process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keySecret) {
    return false;
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = params;
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return false;
  }

  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
  const actualBuffer = Buffer.from(razorpay_signature, 'utf8');

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

/**
 * Cryptographic HMAC SHA256 webhook signature verification.
 */
export function verifyWebhookSignature(params: {
  rawBody: Buffer;
  signature: string;
  secret?: string;
}): boolean {
  const webhookSecret = params.secret || process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return false;
  }

  const { rawBody, signature } = params;
  if (!rawBody || !signature) {
    return false;
  }

  const expectedSignature = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
  const actualBuffer = Buffer.from(signature, 'utf8');

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}
