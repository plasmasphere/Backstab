// BACKSTAB authoritative game server as a Vercel Function.
// The service-role key is read ONLY from the server environment (SUPABASE_SERVICE_ROLE_KEY); it never reaches the browser.
import { createClient } from '@supabase/supabase-js';
import { handle } from '../src/server/handlers';
import { makeStore } from '../src/server/supabaseStore';

const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const admin = url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
const store = admin ? makeStore(admin) : null;

const reply = (res: any, status: number, body: unknown) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
};

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return reply(res, 405, { ok: false, error: 'POST only', code: 'METHOD' });
  if (!admin || !store) return reply(res, 503, { ok: false, error: 'Game server is not configured.', code: 'NOT_CONFIGURED', now: Date.now() });
  const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error } = await admin.auth.getUser(token);
  if (error || !auth.user) return reply(res, 401, { ok: false, error: 'Not signed in.', code: 'UNAUTHENTICATED', now: Date.now() });
  const body = req.body;
  if (typeof body !== 'object' || body === null || typeof body.action !== 'string') return reply(res, 400, { ok: false, error: 'Missing action.', code: 'INVALID_INPUT', now: Date.now() });
  if (JSON.stringify(body).length > 8000) return reply(res, 413, { ok: false, error: 'Request too large.', code: 'TOO_LARGE', now: Date.now() });
  try {
    return reply(res, 200, await handle(store, auth.user.id, body, Date.now()));
  } catch {
    return reply(res, 500, { ok: false, error: 'Server error.', code: 'INTERNAL', now: Date.now() });
  }
}
