/**
 * Public Supabase configuration and URL validation.
 * Safe for client-side inclusion. Does NOT touch secret keys.
 */

export function isUrlValid(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getPublicSupabaseConfig() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const rawAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  const isConfigured = isUrlValid(rawUrl) && Boolean(rawAnonKey);

  return {
    url: rawUrl,
    anonKey: rawAnonKey,
    isConfigured,
  };
}
