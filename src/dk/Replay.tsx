import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { api, friendly } from './api';
import { sb } from './supabase';
import { ReplayEngine } from './replay';
import { activeLines, formatClock } from './timeline';
import { Avatar, Btn, Chat, ErrorLine, Spinner } from './ui/Common';
import { CATEGORIES } from './types';
import type { Results, Room } from './types';
import type { RoomState } from './useRoom';

export function Replay({ s, uid }: { s: RoomState & { room: Room }; uid: string }) {
  const { room, session, scene, characters, lines, players, tracks } = s;
  const isHost = room.host_id === uid;
  const [urls, setUrls] = useState<Record<string, string> | null>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [mine, setMine] = useState<Record<string, string>>({});
  const video = useRef<HTMLVideoElement>(null);
  const engine = useRef<ReplayEngine | null>(null);
  const trackKey = tracks.map((t) => t.id + t.storage_path).sort().join(',');

  useEffect(() => {
    let dead = false;
    if (!tracks.length) { setUrls({}); return; }
    void (async () => {
      const out: Record<string, string> = {};
      for (const t of tracks) {
        const { data } = await sb().storage.from('dk-recordings').createSignedUrl(t.storage_path, 3600);
        if (data?.signedUrl) out[t.user_id] = data.signedUrl;
      }
      if (!dead) setUrls(out);
    })();
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey]);

  useEffect(() => {
    if (!urls || !session) return;
    const e = new ReplayEngine(tracks.filter((t) => urls[t.user_id]).map((t) => ({ userId: t.user_id, url: urls[t.user_id]!, offsetMs: t.offset_ms })), session.duration_ms, video.current);
    e.onTick = (p, pl) => { setPos(p); setPlaying(pl); };
    engine.current = e;
    return () => { e.destroy(); engine.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urls, session?.id]);

  useEffect(() => {
    if (session?.status !== 'done') return;
    void api.results(session.id).then(setResults).catch((e) => setErr(friendly(e)));
  }, [session?.status, session?.id]);

  // Non-host members step forward if the host has gone away; the server decides
  useEffect(() => {
    if (!session || session.status === 'done') return;
    const id = setInterval(() => { void api.advance(session.id, session.status).catch(() => {}); }, 8000);
    return () => clearInterval(id);
  }, [session]);

  const performers = useMemo(() => [...new Set(Object.values(session?.assignments ?? {}))], [session]);
  if (!session || !scene) return <Spinner label="Preparing the theatre" />;
  const status = session.status;
  const nameOf = (id: string) => players.find((p) => p.user_id === id)?.name ?? 'Player';
  const charsOf = (id: string) => characters.filter((c) => session.assignments[c.id] === id).map((c) => c.name).join(', ');
  const hasTrack = (id: string) => tracks.some((t) => t.user_id === id);
  const active = activeLines(lines, pos);
  const advance = async () => { setBusy(true); setErr(null); try { engine.current?.pause(); await api.advance(session.id, status); } catch (e) { setErr(friendly(e)); } setBusy(false); };
  const vote = async (category: string, target: string) => {
    setErr(null);
    try { await api.castVote(session.id, category, target); setMine((m) => ({ ...m, [category]: target })); } catch (e) { setErr(friendly(e)); }
  };

  return (
    <div className="grid gap-5 pt-4 lg:grid-cols-[1.6fr_1fr]">
      <div className="space-y-4">
        <div className="dk-stage relative aspect-video overflow-hidden">
          {scene.video_url && <video ref={video} src={scene.video_url} muted playsInline className="absolute inset-0 size-full object-cover" aria-label="Muted scene video" />}
          <div className="absolute inset-x-0 bottom-0 space-y-1.5 p-3 text-center">
            {active.map((l) => <p key={l.id} className="rounded-lg bg-black/70 px-3 py-2 text-base sm:text-xl"><span className="font-bold text-gold">{characters.find((c) => c.id === l.character_id)?.name}: </span>{l.text}</p>)}
          </div>
          {!scene.video_url && !active.length && <p className="absolute inset-0 flex items-center justify-center dk-title text-2xl text-ash">Replay Theatre</p>}
        </div>

        <div className="dk-card space-y-3 p-4">
          <div className="flex items-center gap-3">
            <Btn className="!px-3" aria-label={playing ? 'Pause' : 'Play'} disabled={!engine.current} onClick={() => (playing ? engine.current?.pause() : engine.current?.play())}>{playing ? <Pause size={18} /> : <Play size={18} />}</Btn>
            <Btn variant="ghost" className="!px-3" aria-label="Restart" onClick={() => { engine.current?.seek(0); }}><RotateCcw size={16} /></Btn>
            <input type="range" min={0} max={session.duration_ms} value={pos} onChange={(e) => engine.current?.seek(Number(e.target.value))} className="flex-1 accent-orange-500" aria-label="Seek" />
            <span className="w-24 text-right text-xs tabular text-ash">{formatClock(pos)} / {formatClock(session.duration_ms)}</span>
          </div>
          {!urls && <p className="text-sm text-ash">Loading everyone's takes…</p>}
          <ul className="grid gap-2 sm:grid-cols-2">
            {performers.map((id) => {
              const p = players.find((x) => x.user_id === id);
              return (
                <li key={id} className="flex items-center gap-2 rounded-xl bg-black/25 p-2 text-sm">
                  <Avatar emoji={p?.avatar ?? '🎭'} size={32} />
                  <span className="min-w-0 flex-1"><b className="block truncate">{nameOf(id)}</b><span className="block truncate text-xs text-ash">{charsOf(id)}</span></span>
                  {hasTrack(id)
                    ? <button className="rounded-lg bg-white/10 px-2 py-1 text-xs" aria-pressed={!!muted[id]} onClick={() => { const m = !muted[id]; setMuted((x) => ({ ...x, [id]: m })); engine.current?.setMuted(id, m); }}>{muted[id] ? 'Unmute' : 'Mute'}</button>
                    : <span className="text-xs text-blood">No take</span>}
                </li>
              );
            })}
          </ul>
        </div>

        {status === 'voting' && (
          <section className="dk-card space-y-3 p-4">
            <h2 className="dk-title text-lg">Vote</h2>
            <p className="text-sm text-ash">Pick a performer for each category. You cannot vote for yourself. You can change a vote until voting closes.</p>
            <div className="space-y-3">
              {CATEGORIES.map((c) => (
                <div key={c.id}>
                  <p className="mb-1 text-sm font-bold">{c.emoji} {c.label}</p>
                  <div className="flex flex-wrap gap-2">
                    {performers.filter((id) => id !== uid && hasTrack(id)).map((id) => (
                      <button key={id} aria-pressed={mine[c.id] === id} onClick={() => void vote(c.id, id)}
                        className={`rounded-full border px-3 py-1.5 text-sm ${mine[c.id] === id ? 'border-gold bg-gold/20 text-gold' : 'border-white/15 bg-white/5 hover:bg-white/10'}`}>{nameOf(id)}</button>
                    ))}
                    {performers.filter((id) => id !== uid && hasTrack(id)).length === 0 && <span className="text-xs text-ash">No other recordings to vote on.</span>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {status === 'done' && (
          <section className="dk-card space-y-3 p-4">
            <h2 className="dk-title text-lg">Results</h2>
            {!results ? <Spinner label="Counting votes" /> : Object.keys(results).length === 0 ? <p className="text-sm text-ash">No votes were cast.</p> : (
              <div className="grid gap-3 sm:grid-cols-2">
                {CATEGORIES.map((c) => {
                  const rows = results[c.id] ?? [];
                  const top = rows[0];
                  return (
                    <div key={c.id} className="rounded-xl bg-black/25 p-3">
                      <p className="text-xs text-ash">{c.emoji} {c.label}</p>
                      {top ? <p className="dk-pop dk-title text-xl text-gold">{top.name}</p> : <p className="text-sm text-ash">No votes</p>}
                      {rows.map((r) => <p key={r.user_id} className="text-xs text-ash">{r.name}: {r.votes}</p>)}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
        <ErrorLine text={err} />
      </div>

      <div className="space-y-4">
        <section className="dk-card space-y-3 p-4">
          <p className="text-xs uppercase tracking-[0.25em] text-gold">{status === 'replay' ? 'Replay theatre' : status === 'voting' ? 'Voting open' : status === 'done' ? 'Finished' : 'Scene recording'}</p>
          <h2 className="dk-title text-lg">{scene.title}</h2>
          {status === 'live' && <p className="text-sm text-ash">Waiting for everyone's takes to upload…</p>}
          {status === 'replay' && (isHost ? <Btn className="w-full" disabled={busy} onClick={() => void advance()}>Open voting</Btn> : <p className="text-sm text-ash">Watch and listen. The host opens voting.</p>)}
          {status === 'voting' && (isHost ? <Btn className="w-full" disabled={busy} onClick={() => void advance()}>Close voting and show results</Btn> : <p className="text-sm text-ash">The host will close voting.</p>)}
          {status === 'done' && (isHost ? <Btn className="w-full" disabled={busy} onClick={() => { setBusy(true); void api.backToLobby(room.id).catch((e) => setErr(friendly(e))).finally(() => setBusy(false)); }}>Play again</Btn> : <p className="text-sm text-ash">Waiting for the host to start another round.</p>)}
          <Btn variant="ghost" className="w-full" onClick={() => void api.leaveRoom(room.id).finally(() => { window.location.hash = '/'; })}>Leave room</Btn>
        </section>
        <Chat className="h-80" messages={s.messages} myId={uid} onSend={(b) => api.sendMessage(room.id, b).catch((e) => { throw new Error(friendly(e)); })} />
      </div>
    </div>
  );
}
