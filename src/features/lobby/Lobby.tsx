import { useState, useSyncExternalStore } from 'react';
import { Copy, Crown, LogOut, Play } from 'lucide-react';
import type { OnlineSession } from '../../services/online/OnlineSession';
import { Avatar, Button, Eyebrow, Panel } from '../common/ui';

export function Lobby({ session }: { session: OnlineSession }) {
  const room = useSyncExternalStore(session.subscribe.bind(session), () => session.getRoom());
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const host = session.isHost();
  const link = `${window.location.origin}${window.location.pathname}?room=${room.code ?? ''}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setMsg(`Share this link: ${link}`);
    }
  };

  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col gap-5 px-4 py-8">
      <header className="text-center">
        <Eyebrow tone="gold">Room code</Eyebrow>
        <p className="mt-2 font-display text-7xl leading-none tracking-[0.15em]" aria-label={`Room code ${room.code ?? ''}`}>{room.code ?? '·····'}</p>
        <Button variant="ghost" className="mt-4 !min-h-10 text-sm" onClick={() => void copy()}><Copy className="mr-2 inline" size={16} aria-hidden />{copied ? 'Copied!' : 'Copy invite link'}</Button>
      </header>

      <Panel>
        <div className="flex items-baseline justify-between"><Eyebrow>Players</Eyebrow><span className="tabular text-sm text-ash">{room.players.length}/10</span></div>
        <ul className="mt-3 space-y-2">
          {room.players.map((p) => (
            <li key={p.userId} className="flex items-center gap-3 rounded-xl bg-ink-3 px-3 py-2">
              <Avatar emoji={p.avatar} size="sm" />
              <span className="flex-1 truncate font-semibold">{p.name}{p.userId === session.myId ? ' (you)' : ''}</span>
              {p.userId === room.hostId && <Crown size={16} className="text-gold" aria-label="Host" />}
            </li>
          ))}
        </ul>
        {room.players.length < 2 && <p className="mt-3 text-sm text-ash">Waiting for at least one more player…</p>}
      </Panel>

      {room.fatal && <p role="alert" className="text-center text-blood">{room.fatal}</p>}
      {!room.connected && <p className="text-center text-xs text-ash">Connecting live updates…</p>}

      {host ? (
        <Button disabled={room.players.length < 2} onClick={() => void session.startMatch().then((r) => setMsg(r.ok ? null : (r.error ?? 'Could not start.')))}><Play className="mr-2 inline" size={18} aria-hidden />Start match</Button>
      ) : (
        <p className="text-center text-ash">Waiting for the host to start…</p>
      )}
      {msg && <p role="alert" className="text-center text-sm text-blood">{msg}</p>}
      <Button variant="quiet" onClick={() => session.exit()}><LogOut className="mr-2 inline" size={16} aria-hidden />Leave room</Button>
    </div>
  );
}
