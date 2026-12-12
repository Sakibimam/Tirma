import 'server-only';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { isUrlValid } from './config';

let cachedAdminClient: SupabaseClient | null = null;

/**
 * Returns an administrative Supabase client using SUPABASE_SERVICE_ROLE_KEY.
 * STRICTLY SERVER-SIDE ONLY. Bypasses RLS for secure order fulfillment & webhooks.
 * Never import or invoke from client components.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !isUrlValid(url) || !serviceKey) {
    return null;
  }

  if (!cachedAdminClient) {
    cachedAdminClient = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  return cachedAdminClient;
}

export interface DbOrderRecord {
  id?: number;
  order_reference: string;
  lookup_token: string;
  customer_email: string;
  customer_name: string;
  customer_phone?: string | null;
  shipping_address: string;
  city: string;
  state?: string | null;
  postal_code: string;
  packaging?: string;
  subtotal: number;
  discount_code?: string | null;
  discount_amount?: number;
  shipping_fee?: number;
  total_amount: number;
  payment_status: 'pending' | 'paid' | 'failed' | 'simulated_test';
  fulfillment_status: 'pending' | 'packed' | 'in_transit' | 'delivered';
  payment_gateway_id?: string | null;
  tracking_number?: string | null;
  user_id?: string | null;
}

export interface DbOrderItemRecord {
  id?: number;
  order_id: number;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  selected_size: string;
}

export interface DbPaymentRecord {
  id?: number;
  order_id: number;
  gateway: string;
  gateway_order_id?: string | null;
  gateway_payment_id?: string | null;
  gateway_signature?: string | null;
  amount: number;
  currency: string;
  status: 'pending' | 'captured' | 'failed' | 'refunded' | 'simulated_test';
  error_message?: string | null;
}
