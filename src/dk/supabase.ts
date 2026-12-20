import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const configured = Boolean(url && key);
let client: SupabaseClient | null = null;

export function sb(): SupabaseClient {
  if (!url || !key) throw new Error('not_configured');
  client ??= createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  return client;
}

let pending: Promise<string> | null = null;
/** Returns the signed-in user id, creating an anonymous guest session on first visit. */
export function ensureUser(): Promise<string> {
  pending ??= (async () => {
    const s = await sb().auth.getSession();
    if (s.data.session?.user) return s.data.session.user.id;
    const { data, error } = await sb().auth.signInAnonymously();
    if (error || !data.user) {
      pending = null;
      throw new Error(error?.message ?? 'sign_in_failed');
    }
    return data.user.id;
  })();
  return pending;
}
