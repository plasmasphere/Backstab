// Live end-to-end driver: N anonymous players play against the DEPLOYED game server + Supabase.
// Uses only public values (project URL, publishable key). Run: BASE=https://... SB_URL=... SB_KEY=... npx tsx tests/e2e/online-match.ts
import { createClient } from '@supabase/supabase-js';
import { specFor, autoFill, fixDistinct } from '../../src/features/challenges/specs';
import { specInputFor } from '../../src/features/game/SocialPanel';

const BASE = process.env.BASE!, SB_URL = process.env.SB_URL!, SB_KEY = process.env.SB_KEY!;
const N = Number(process.env.PLAYERS ?? 4), MAX_MS = Number(process.env.MAX_MS ?? 240000);
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

type P = { sb: ReturnType<typeof createClient>; id: string; token: string; name: string };
const players: P[] = [];
for (let i = 0; i < N; i++) {
  const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.signInAnonymously();
  if (error || !data.session) { log('ANON SIGN-IN FAILED', error?.message); process.exit(2); }
  players.push({ sb, id: data.user!.id, token: data.session.access_token, name: `Bot${i + 1}` });
}
log('signed in', players.length, 'anonymous players');

const call = async (p: P, body: Record<string, unknown>) => {
  const r = await fetch(`${BASE}/api/game`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${p.token}` }, body: JSON.stringify(body) });
  return (await r.json()) as any;
};

const c = await call(players[0], { action: 'create_room', name: players[0].name, avatar: 'fox' });
if (!c.ok) { log('create_room failed', JSON.stringify(c)); process.exit(3); }
const roomId = c.data.roomId, code = c.data.code;
log('room created', code);
for (const p of players.slice(1)) {
  const j = await call(p, { action: 'join_room', code, name: p.name, avatar: 'owl' });
  if (!j.ok) { log('join failed', JSON.stringify(j)); process.exit(4); }
}
log('all joined');
const s = await call(players[0], { action: 'start_match', roomId });
if (!s.ok) { log('start_match failed', JSON.stringify(s)); process.exit(5); }
log('match started');

const viewOf = async (p: P): Promise<any | null> => {
  const { data } = await p.sb.from('player_views').select('view').eq('user_id', p.id).order('updated_at', { ascending: false }).limit(1).maybeSingle();
  return (data as any)?.view ?? null;
};

const t0 = Date.now(); let lastKey = ''; const seen = new Set<string>(); let submits = 0, subErrors = 0; let leak = false;
while (Date.now() - t0 < MAX_MS) {
  let phase = '', round = 0;
  for (const p of players) {
    const v = await viewOf(p);
    if (!v) continue;
    phase = v.phase; round = v.round;
    seen.add(`${v.round}:${v.phase}`);
    // privacy: nobody should see another player's secret objective in their own view
    const mine = JSON.stringify(v.me?.objective ?? null);
    for (const o of players) if (o !== p) { const ov = await viewOf(o); if (ov?.me?.objective && mine !== JSON.stringify(ov.me.objective) && JSON.stringify(v).includes(JSON.stringify(ov.me.objective.text ?? '@@'))) leak = true; }
    const cur = v.current;
    if (cur?.stage && cur.actors.includes(v.me.id) && !cur.submitted.includes(v.me.id) && v.me.mySubmissions[cur.stage.id] === undefined) {
      const input = specInputFor(v, v.me.id, v.me.secret);
      const res = input ? specFor(input) : null;
      if (res && (res as any).spec) {
        const payload = fixDistinct((res as any).spec, autoFill((res as any).spec, 0));
        const r = await call(p, { action: 'submit', roomId, stageId: cur.stage.id, payload, key: `${v.round}:${cur.stage.id}` });
        if (r.ok) submits++; else { subErrors++; log('submit error', cur.stage.id, r.code, r.error); }
      }
    }
  }
  for (const p of players) await call(p, { action: 'heartbeat', roomId });
  await call(players[0], { action: 'advance', roomId });
  const key = `${round}:${phase}`;
  if (key !== lastKey) { log('phase', key); lastKey = key; }
  if (phase === 'RESULTS') break;
  await new Promise((r) => setTimeout(r, 1500));
}
log('DONE', JSON.stringify({ lastPhase: lastKey, distinctPhasesSeen: seen.size, submits, subErrors, privacyLeak: leak, finished: lastKey.endsWith('RESULTS') }));
process.exit(0);
