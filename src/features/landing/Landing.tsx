import { useState } from 'react';
import { Users, Globe, KeyRound, Play } from 'lucide-react';
import { HUMAN_AVATARS } from '../../services/local-sim/LocalGame';
import { Avatar, Button, Eyebrow, Panel, cx } from '../common/ui';
import { unlockAudio } from '../../services/audio';

export interface PracticeSettings {
  name: string;
  avatar: string;
  bots: number;
}

export interface OnlineHandlers {
  onCreate: (name: string, avatar: string) => Promise<string | null>;
  onJoin: (code: string, name: string, avatar: string) => Promise<string | null>;
}

export function Landing({ onPractice, online }: { onPractice: (s: PracticeSettings) => void; online?: OnlineHandlers }) {
  const [code, setCode] = useState(() => {
    try { return (new URLSearchParams(window.location.search).get('room') ?? '').toUpperCase().slice(0, 5); } catch { return ''; }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<string | null>) => {
    unlockAudio();
    setBusy(true);
    setError(null);
    try { setError(await fn()); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); }
  };
  const [name, setName] = useState(() => {
    try { return localStorage.getItem('backstab.name') ?? ''; } catch { return ''; }
  });
  const [avatar, setAvatar] = useState(HUMAN_AVATARS[0] as string);
  const [bots, setBots] = useState(3);
  const valid = name.trim().length >= 1;

  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col gap-6 px-4 py-8">
      <header className="pt-4 text-center">
        <h1 className="font-display text-6xl leading-none tracking-tight sm:text-7xl">BACK<span className="text-gold">STAB</span></h1>
        <p className="mt-3 text-sm font-bold uppercase tracking-[0.3em] text-ash">Trust nobody. Blame everybody.</p>
      </header>

      <Panel>
        <Eyebrow>Who are you?</Eyebrow>
        <label className="mt-3 block">
          <span className="sr-only">Your name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="Your name" autoComplete="nickname" className="h-12 w-full rounded-xl border border-ivory/20 bg-ink-3 px-4 text-lg placeholder:text-ash focus:border-gold" />
        </label>
        <div className="mt-3 grid grid-cols-5 gap-2" role="radiogroup" aria-label="Avatar">
          {HUMAN_AVATARS.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={avatar === a} aria-label={`Avatar ${a}`} onClick={() => setAvatar(a)} className={cx('grid h-12 place-items-center rounded-xl border', avatar === a ? 'border-gold bg-gold/15' : 'border-ivory/15 bg-ink-3')}>
              <Avatar emoji={a} />
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="border-gold/30">
        <div className="flex items-center gap-2"><Users size={18} className="text-gold" aria-hidden /><Eyebrow tone="gold">Practice table · simulated players</Eyebrow></div>
        <p className="mt-2 text-sm text-ash">Play a full 4-round match right now against computer-controlled players. Nothing here is online.</p>
        <div className="mt-4 flex items-center justify-between"><span className="font-semibold">Opponents</span><span className="tabular text-2xl font-black">{bots}</span></div>
        <input type="range" min={1} max={9} value={bots} onChange={(e) => setBots(Number(e.target.value))} aria-label="Number of simulated opponents" className="w-full accent-[#F4D35E]" />
        <p className="mb-4 text-xs text-ash">{bots + 1} players total</p>
        <Button
          className="w-full"
          disabled={!valid}
          onClick={() => {
            unlockAudio();
            try { localStorage.setItem('backstab.name', name.trim()); } catch { /* ignore */ }
            onPractice({ name: name.trim(), avatar, bots });
          }}
        >
          <Play className="mr-2 inline" size={18} aria-hidden />Start practice match
        </Button>
      </Panel>

      <Panel className={online ? 'border-gold/30' : undefined}>
        <div className="flex items-center gap-2"><Globe size={18} className={online ? 'text-gold' : 'text-ash'} aria-hidden /><Eyebrow tone={online ? 'gold' : 'ash'}>Online rooms with friends</Eyebrow></div>
        {online ? (
          <>
            <p className="mt-2 text-sm text-ash">Real players on their own devices. Create a room and share the code, or join one.</p>
            <Button className="mt-3 w-full" disabled={!valid || busy} onClick={() => void run(() => online.onCreate(name.trim(), avatar))}>Create room</Button>
            <div className="mt-3 flex gap-3">
              <input aria-label="Room code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))} placeholder="CODE" maxLength={5} autoCapitalize="characters" autoComplete="off" className="h-12 w-28 rounded-xl border border-ivory/20 bg-ink-3 px-3 text-center text-lg font-black tracking-[0.3em] placeholder:text-ash focus:border-gold" />
              <Button variant="ghost" className="flex-1" disabled={!valid || code.length !== 5 || busy} onClick={() => void run(() => online.onJoin(code, name.trim(), avatar))}><KeyRound className="mr-1 inline" size={16} aria-hidden />Join with code</Button>
            </div>
            {!valid && <p className="mt-2 text-xs text-ash">Enter your name first.</p>}
            {error && <p role="alert" className="mt-2 text-sm font-semibold text-blood">{error}</p>}
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-ash">Real multiplayer rooms need the Supabase backend, which is not connected in this build. These buttons stay disabled until it is.</p>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Button variant="ghost" disabled>Create room</Button>
              <Button variant="ghost" disabled><KeyRound className="mr-1 inline" size={16} aria-hidden />Join with code</Button>
            </div>
          </>
        )}
      </Panel>

      <p className="text-center text-xs text-ash">2–10 players · 4 rounds · about 15–25 minutes</p>
    </div>
  );
}
