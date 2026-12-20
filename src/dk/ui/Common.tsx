import { useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Clapperboard, Mic, Send, Trophy, User } from 'lucide-react';
import { createMeter, openMic, recordingSupported } from '../recorder';
import type { Message } from '../types';

export function Btn({ variant = 'flame', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'flame' | 'ghost' }) {
  return <button {...p} className={`dk-btn ${variant === 'flame' ? 'dk-flame' : 'dk-ghost'} ${className}`} />;
}

export function Avatar({ emoji, size = 40 }: { emoji: string; size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-ink-3 ring-1 ring-white/10" style={{ width: size, height: size, fontSize: size * 0.55 }} aria-hidden>
      {emoji}
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="dk-bg min-h-dvh">
      <div className="dk-lights" aria-hidden />
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <a href="#/" className="flex items-center gap-2" aria-label="Dubbing Kadai home">
          <Clapperboard className="text-gold" size={26} />
          <span className="dk-title text-xl leading-none sm:text-2xl">Dubbing <span className="text-gold">Kadai</span></span>
        </a>
        <nav className="flex items-center gap-1 text-sm">
          <a href="#/board" className="dk-btn dk-ghost !min-h-10 !px-3 !py-2"><Trophy size={16} /><span className="hidden sm:inline">Leaderboard</span></a>
          <a href="#/me" className="dk-btn dk-ghost !min-h-10 !px-3 !py-2"><User size={16} /><span className="hidden sm:inline">Profile</span></a>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-10">{children}</main>
    </div>
  );
}

export function ErrorLine({ text }: { text: string | null }) {
  return text ? <p role="alert" className="rounded-lg bg-blood/15 px-3 py-2 text-sm text-blood">{text}</p> : null;
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <div role="status" className="flex items-center justify-center gap-3 py-16 text-ash"><span className="size-5 animate-spin rounded-full border-2 border-gold border-t-transparent" />{label}</div>;
}

const REACTIONS = ['😂', '🔥', '👏', '😱', '💀'];

export function Chat({ messages, myId, onSend, className = '' }: { messages: Message[]; myId: string; onSend: (body: string) => Promise<void>; className?: string }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);
  const send = async (body: string) => {
    const b = body.trim();
    if (!b) return;
    setErr(null);
    try { await onSend(b); setText(''); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <section className={`dk-card flex min-h-0 flex-col ${className}`} aria-label="Room chat">
      <div className="dk-scroll flex-1 space-y-1.5 overflow-y-auto p-3 text-sm" aria-live="polite">
        {messages.length === 0 && <p className="text-ash">No messages yet. Say something.</p>}
        {messages.map((m) =>
          m.kind === 'system' ? (
            <p key={m.id} className="text-center text-xs text-ash">{m.body}</p>
          ) : (
            <p key={m.id} className="break-words">
              <span className={m.user_id === myId ? 'font-bold text-gold' : 'font-bold text-flame'}>{m.name}</span>
              <span className="text-ash">: </span>{m.body}
            </p>
          ),
        )}
        <div ref={end} />
      </div>
      {err && <p className="px-3 pb-1 text-xs text-blood">{err}</p>}
      <div className="flex items-center gap-1 px-2 pt-1">
        {REACTIONS.map((r) => <button key={r} className="rounded-md px-1.5 py-1 text-lg hover:bg-white/10" onClick={() => void send(r)} aria-label={`Send ${r}`}>{r}</button>)}
      </div>
      <form className="flex gap-2 p-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <input className="dk-input" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="Type a message" aria-label="Chat message" />
        <Btn type="submit" className="!px-3" aria-label="Send message"><Send size={18} /></Btn>
      </form>
    </section>
  );
}

/** Lets a player check their own microphone. Nothing is recorded or sent anywhere. */
export function MicTest() {
  const [state, setState] = useState<'idle' | 'on' | 'denied' | 'unsupported'>(recordingSupported() ? 'idle' : 'unsupported');
  const [level, setLevel] = useState(0);
  const stream = useRef<MediaStream | null>(null);
  const meter = useRef<ReturnType<typeof createMeter> | null>(null);
  const raf = useRef(0);
  const stop = () => {
    cancelAnimationFrame(raf.current);
    meter.current?.close();
    stream.current?.getTracks().forEach((t) => t.stop());
    meter.current = null; stream.current = null; setLevel(0);
  };
  useEffect(() => stop, []);
  const start = async () => {
    try {
      stream.current = await openMic();
      meter.current = createMeter(stream.current);
      setState('on');
      const tick = () => { setLevel(meter.current?.level() ?? 0); raf.current = requestAnimationFrame(tick); };
      tick();
    } catch { setState('denied'); }
  };
  if (state === 'unsupported') return <p className="text-sm text-blood">This browser cannot record audio. Use a recent Chrome, Edge, Firefox or Safari.</p>;
  return (
    <div className="space-y-2">
      {state === 'on' ? (
        <>
          <div className="h-3 overflow-hidden rounded-full bg-black/50" role="meter" aria-label="Microphone level" aria-valuenow={Math.round(level * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-gradient-to-r from-gold to-flame transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
          <p className="text-xs text-ash">Say something. The bar should move. Only you can hear this.</p>
          <Btn variant="ghost" onClick={() => { stop(); setState('idle'); }}>Stop test</Btn>
        </>
      ) : (
        <Btn variant="ghost" onClick={() => void start()}><Mic size={18} /> Test microphone</Btn>
      )}
      {state === 'denied' && <p className="text-sm text-blood">Microphone blocked. Allow it in your browser's site settings, then try again.</p>}
    </div>
  );
}
