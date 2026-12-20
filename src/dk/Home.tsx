import { useEffect, useState } from 'react';
import { Film, Mic2, Users } from 'lucide-react';
import { api, friendly } from './api';
import { go } from './router';
import { loadProfile, saveProfile } from './profile';
import { normalizeCode, validRoomCode } from './timeline';
import { AVATARS } from './types';
import type { Mode } from './types';
import { sb } from './supabase';
import { Avatar, Btn, ErrorLine } from './ui/Common';

export function Home({ inviteCode }: { inviteCode?: string }) {
  const [profile, setProfile] = useState(loadProfile);
  const [code, setCode] = useState(inviteCode ? normalizeCode(inviteCode) : '');
  const [modes, setModes] = useState<Mode[]>([]);
  const [mode, setMode] = useState('random_chaos');
  const [max, setMax] = useState(10);
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void sb().from('dk_modes').select('*').order('sort').then(({ data }) => setModes((data as Mode[] | null) ?? []));
  }, []);

  const nameOk = profile.name.trim().length >= 1;
  const update = (p: typeof profile) => { setProfile(p); saveProfile(p); };

  const create = async () => {
    setBusy('create'); setErr(null);
    try { const r = await api.createRoom(profile.name.trim(), profile.avatar, mode, max); go(`/room/${r.room_id}`); }
    catch (e) { setErr(friendly(e)); setBusy(null); }
  };
  const join = async () => {
    if (!validRoomCode(code)) { setErr('Room codes have 5 letters or numbers.'); return; }
    setBusy('join'); setErr(null);
    try { const r = await api.joinRoom(code, profile.name.trim(), profile.avatar); go(`/room/${r.room_id}`); }
    catch (e) { setErr(friendly(e)); setBusy(null); }
  };

  return (
    <div className="space-y-8 pt-4">
      <section className="text-center">
        <p className="mb-2 text-xs uppercase tracking-[0.3em] text-gold">Tamil Cinema. Your Voice. Your Chaos.</p>
        <h1 className="dk-title text-5xl leading-[0.95] sm:text-7xl">Dubbing <span className="bg-gradient-to-b from-gold to-flame bg-clip-text text-transparent">Kadai</span></h1>
        <p className="mx-auto mt-4 max-w-xl text-ash">Get a role, watch the muted scene, and dub it live with your own voice. Everyone's takes play together at the end, then your friends vote on the funniest.</p>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <section className="dk-card space-y-4 p-5">
          <h2 className="dk-title text-lg">Who are you?</h2>
          <label className="block space-y-1 text-sm"><span className="text-ash">Display name</span>
            <input className="dk-input" value={profile.name} maxLength={24} onChange={(e) => update({ ...profile, name: e.target.value })} placeholder="e.g. Thala Fan" />
          </label>
          <div>
            <p className="mb-2 text-sm text-ash">Avatar</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Avatar">
              {AVATARS.map((a) => (
                <button key={a} role="radio" aria-checked={profile.avatar === a} aria-label={`Avatar ${a}`} onClick={() => update({ ...profile, avatar: a })}
                  className={`rounded-full p-0.5 ${profile.avatar === a ? 'ring-2 ring-gold' : 'opacity-70 hover:opacity-100'}`}><Avatar emoji={a} size={44} /></button>
              ))}
            </div>
          </div>
          <ErrorLine text={err} />
        </section>

        <div className="space-y-5">
          <section className="dk-card space-y-3 p-5">
            <h2 className="dk-title flex items-center gap-2 text-lg"><Users size={18} className="text-gold" /> Join a room</h2>
            <div className="flex gap-2">
              <input className="dk-input dk-title text-center text-xl tracking-[0.3em]" value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} placeholder="CODE" aria-label="Room code" inputMode="text" autoCapitalize="characters" />
              <Btn onClick={() => void join()} disabled={!nameOk || busy !== null}>{busy === 'join' ? 'Joining' : 'Join'}</Btn>
            </div>
            {inviteCode && <p className="text-xs text-gold">You were invited. Enter your name and press Join.</p>}
          </section>

          <section className="dk-card space-y-3 p-5">
            <h2 className="dk-title flex items-center gap-2 text-lg"><Film size={18} className="text-gold" /> Create a private room</h2>
            <label className="block space-y-1 text-sm"><span className="text-ash">Game mode</span>
              <select className="dk-input" value={mode} onChange={(e) => setMode(e.target.value)}>
                {modes.map((m) => <option key={m.id} value={m.id}>{m.name}: {m.tagline}</option>)}
              </select>
            </label>
            <label className="block space-y-1 text-sm"><span className="text-ash">Players (2 to 10): {max}</span>
              <input type="range" min={2} max={10} value={max} onChange={(e) => setMax(Number(e.target.value))} className="w-full accent-orange-500" />
            </label>
            <Btn className="w-full" onClick={() => void create()} disabled={!nameOk || busy !== null}><Mic2 size={18} /> {busy === 'create' ? 'Creating' : 'Create room'}</Btn>
          </section>
        </div>
      </div>

      <section className="dk-card p-5">
        <h2 className="dk-title mb-3 text-lg">How it works</h2>
        <ol className="grid gap-3 text-sm text-ash sm:grid-cols-4">
          <li><b className="text-ivory">1. Gather.</b> Make a room, share the code or link, test your mic and press Ready.</li>
          <li><b className="text-ivory">2. Get roles.</b> Each player is assigned a character and sees their lines.</li>
          <li><b className="text-ivory">3. Dub.</b> The scene plays muted for everyone at the same moment. Perform your role. Your phone or laptop records only your own mic.</li>
          <li><b className="text-ivory">4. Replay and vote.</b> All takes play together. Vote for the funniest voice, best drama and more.</li>
        </ol>
      </section>
    </div>
  );
}
