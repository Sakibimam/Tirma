import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getPublicSupabaseConfig } from './config';

let clientInstance: SupabaseClient | null = null;

/**
 * Returns a public browser-safe Supabase client using NEXT_PUBLIC_SUPABASE_ANON_KEY.
 * Returns null if Supabase is not yet configured or URL is malformed.
 * Strictly uses public anon key and enforces Row Level Security.
 */
export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const config = getPublicSupabaseConfig();
  if (!config.isConfigured) {
    return null;
  }

  if (!clientInstance) {
    clientInstance = createClient(config.url, config.anonKey);
  }

  return clientInstance;
}
