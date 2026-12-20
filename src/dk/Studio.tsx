import { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { api, friendly } from './api';
import { lastRtt, serverNow, startClockSync, syncClock } from './clock';
import { createMeter, openMic, pickFormat, TakeRecorder } from './recorder';
import { loadPending, savePending } from './pending';
import { activeLines, charactersOf, formatClock, isAssigned, nextLine, phaseAt } from './timeline';
import { uploadTake } from './upload';
import type { UploadState } from './upload';
import { Avatar, Btn, Chat, ErrorLine } from './ui/Common';
import type { Room } from './types';
import type { RoomState } from './useRoom';

export function Studio({ s, uid }: { s: RoomState & { room: Room }; uid: string }) {
  const { room, session, scene, characters, lines, players, tracks } = s;
  const startsAt = session ? new Date(session.starts_at).getTime() : 0;
  const duration = session?.duration_ms ?? 0;
  const [now, setNow] = useState(serverNow());
  const [micState, setMicState] = useState<'pending' | 'ready' | 'denied' | 'unsupported'>('pending');
  const [level, setLevel] = useState(0);
  const [micOn, setMicOn] = useState(true);
  const [upload, setUpload] = useState<UploadState>('idle');
  const [err, setErr] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<TakeRecorder | null>(null);
  const meter = useRef<ReturnType<typeof createMeter> | null>(null);
  const finishing = useRef(false);
  const retryTake = useRef<Parameters<typeof uploadTake>[0] | null>(null);

  const mine = useMemo(() => (session ? charactersOf(session.assignments, characters, uid) : []), [session, characters, uid]);
  const performer = session ? isAssigned(session.assignments, uid) : false;
  const phase = phaseAt(now, startsAt, duration);
  const pos = Math.max(0, Math.min(duration, now - startsAt));
  const rtt = lastRtt();

  // Server-authoritative clock
  useEffect(() => startClockSync(), []);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 100);
    return () => clearInterval(id);
  }, []);

  // Open the microphone as soon as the studio opens (permission prompt happens in the countdown)
  useEffect(() => {
    if (!performer) return;
    const fmt = pickFormat();
    if (!fmt || !navigator.mediaDevices?.getUserMedia) { setMicState('unsupported'); return; }
    let dead = false;
    openMic().then((st) => {
      if (dead) { st.getTracks().forEach((t) => t.stop()); return; }
      stream.current = st;
      recorder.current = new TakeRecorder(st, fmt);
      meter.current = createMeter(st);
      setMicState('ready');
    }).catch(() => setMicState('denied'));
    return () => { dead = true; stream.current?.getTracks().forEach((t) => t.stop()); meter.current?.close(); };
  }, [performer]);

  useEffect(() => {
    if (micState !== 'ready') return;
    const id = setInterval(() => setLevel(meter.current?.level() ?? 0), 80);
    return () => clearInterval(id);
  }, [micState]);

  // Start recording at the shared start time; stop at the end; upload
  useEffect(() => {
    if (!session || micState !== 'ready' || !recorder.current) return;
    const rec = recorder.current;
    const untilStart = startsAt - serverNow();
    const t1 = setTimeout(() => { if (!rec.active && !finishing.current) rec.start(); }, Math.max(0, untilStart));
    return () => clearTimeout(t1);
  }, [session, micState, startsAt]);

  useEffect(() => {
    if (!session || !performer || finishing.current) return;
    if (phase !== 'ended') return;
    finishing.current = true;
    const rec = recorder.current;
    void (async () => {
      setUpload('uploading');
      try {
        // Resume a take saved before a reload, if any
        const take = rec?.active ? await rec.stop() : null;
        const pending = take ? {
          sessionId: session.id, roomId: room.id, userId: uid, blob: take.blob, upload: take.fmt.upload, ext: take.fmt.ext,
          offsetMs: take.startedServerMs - startsAt, durationMs: take.durationMs,
        } : await loadPending(session.id) ?? null;
        if (!pending) { setUpload('failed'); setErr('No recording was captured for you.'); return; }
        if (take) await savePending(session.id, pending);
        retryTake.current = pending;
        await uploadTake(pending);
        setUpload('done');
      } catch (e) {
        setUpload('failed'); setErr(friendly(e));
      } finally {
        stream.current?.getTracks().forEach((t) => t.stop());
      }
    })();
  }, [phase, session, performer, room.id, uid, startsAt]);

  // After the scene ends, any member nudges the room forward once uploads are in (server enforces the rules)
  useEffect(() => {
    if (!session || phase !== 'ended' || session.status !== 'live') return;
    const id = setInterval(() => { void api.advance(session.id, 'live').catch(() => {}); }, 2500);
    return () => clearInterval(id);
  }, [session, phase]);

  // Video follows the shared clock (always muted)
  useEffect(() => {
    const v = video.current;
    if (!v || !scene?.video_url || phase !== 'live') return;
    v.muted = true;
    if (Math.abs(v.currentTime * 1000 - pos) > 600) v.currentTime = pos / 1000;
    if (v.paused) void v.play().catch(() => {});
  }, [phase, pos, scene?.video_url]);

  const retry = async () => {
    const p = retryTake.current;
    if (!p) return;
    setErr(null); setUpload('uploading');
    try { await uploadTake(p, 3); setUpload('done'); } catch (e) { setUpload('failed'); setErr(friendly(e)); }
  };

  if (!session || !scene) return <p className="py-16 text-center text-ash">Loading the studio…</p>;

  const countdown = Math.max(0, Math.ceil((startsAt - now) / 1000));
  const active = activeLines(lines, pos);
  const upNext = nextLine(lines, pos);
  const charName = (id: string) => characters.find((c) => c.id === id)?.name ?? '';
  const uploaded = new Set(tracks.map((t) => t.user_id));
  const performers = [...new Set(Object.values(session.assignments))];

  return (
    <div className="grid gap-5 pt-4 lg:grid-cols-[1.6fr_1fr]">
      <div className="space-y-4">
        <div className="dk-stage relative aspect-video overflow-hidden">
          {scene.video_url && <video ref={video} src={scene.video_url} muted playsInline className="absolute inset-0 size-full object-cover" aria-label="Muted scene video" />}
          <div className="absolute inset-0 flex flex-col items-center justify-end p-4 text-center">
            {phase === 'countdown' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60">
                <p className="text-sm uppercase tracking-[0.3em] text-gold">Scene starts in</p>
                <p className="dk-title dk-pop text-8xl" key={countdown}>{countdown}</p>
              </div>
            )}
            {phase === 'live' && (
              <div className="w-full space-y-1.5" aria-live="polite">
                {active.map((l) => (
                  <p key={l.id} className="rounded-lg bg-black/70 px-3 py-2 text-base sm:text-xl">
                    <span className="font-bold text-gold">{charName(l.character_id)}: </span>{l.text}
                  </p>
                ))}
              </div>
            )}
            {phase === 'ended' && <p className="absolute inset-0 flex items-center justify-center bg-black/60 dk-title text-3xl">That's a wrap!</p>}
          </div>
          {phase === 'live' && performer && micOn && micState === 'ready' && <span className="dk-rec absolute right-3 top-3 flex items-center gap-1 rounded-full bg-blood px-2 py-1 text-xs font-bold"><span className="size-2 rounded-full bg-white" /> REC</span>}
        </div>

        <div aria-label="Scene timeline" role="progressbar" aria-valuemin={0} aria-valuemax={duration} aria-valuenow={Math.round(pos)} className="space-y-1">
          <div className="relative h-3 overflow-hidden rounded-full bg-white/10">
            {lines.map((l) => <span key={l.id} className="absolute top-0 h-full bg-white/25" style={{ left: `${(l.start_ms / duration) * 100}%`, width: `${((l.end_ms - l.start_ms) / duration) * 100}%` }} />)}
            <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-gold to-flame" style={{ width: `${(pos / duration) * 100}%` }} />
          </div>
          <div className="flex justify-between text-xs tabular text-ash"><span>{formatClock(pos)}</span><span>{formatClock(duration)}</span></div>
        </div>

        <section className="dk-card space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="dk-title text-lg">{scene.title}</h2>
            <p className={`flex items-center gap-1 text-xs ${s.connected ? 'text-emerald-300' : 'text-blood'}`}>{s.connected ? <Wifi size={14} /> : <WifiOff size={14} />}{s.connected ? 'Live' : 'Reconnecting'} · sync {rtt ? `${Math.round(rtt)} ms` : '…'}</p>
          </div>
          {performer ? (
            <>
              <p className="text-sm text-ash">You are performing:</p>
              <div className="flex flex-wrap gap-2">{mine.map((c) => <span key={c.id} className="rounded-xl bg-gold/15 px-3 py-1.5 text-sm"><b className="text-gold">{c.name}</b> <span className="text-ash">· {c.description}</span></span>)}</div>
              <div className="flex items-center gap-3 pt-1">
                <div className="h-3 flex-1 overflow-hidden rounded-full bg-black/50" role="meter" aria-label="Your microphone level" aria-valuenow={Math.round(level * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full bg-gradient-to-r from-gold to-flame transition-[width] duration-75" style={{ width: `${micOn ? Math.round(level * 100) : 0}%` }} />
                </div>
                <Btn variant="ghost" className="!min-h-10 !px-3" disabled={micState !== 'ready' || phase === 'ended'} aria-pressed={!micOn}
                  onClick={() => { const next = !micOn; setMicOn(next); stream.current?.getAudioTracks().forEach((t) => { t.enabled = next; }); }}>
                  {micOn ? <Mic size={16} /> : <MicOff size={16} />} {micOn ? 'Mic on' : 'Muted'}
                </Btn>
              </div>
              {micState === 'denied' && <p className="text-sm text-blood">Your microphone is blocked, so nothing will be recorded. Allow it in your browser's site settings and reload this page.</p>}
              {micState === 'unsupported' && <p className="text-sm text-blood">This browser cannot record audio.</p>}
              {upNext && phase === 'live' && <p className="text-xs text-ash">Next line: {charName(upNext.character_id)} in {formatClock(upNext.start_ms - pos)}</p>}
            </>
          ) : <p className="text-sm text-ash">You are a spectator this round. Cheer in the chat.</p>}
          <ErrorLine text={err} />
          {phase === 'ended' && performer && (
            <p className="flex items-center gap-2 text-sm" role="status">
              {upload === 'uploading' && <><span className="size-4 animate-spin rounded-full border-2 border-gold border-t-transparent" /> Uploading your take…</>}
              {upload === 'done' && <span className="text-emerald-300">Your take is saved.</span>}
              {upload === 'failed' && <><span className="text-blood">Upload failed.</span> <Btn variant="ghost" className="!min-h-9 !px-3 !py-1" onClick={() => void retry()}><RefreshCw size={14} /> Retry</Btn></>}
            </p>
          )}
        </section>
      </div>

      <div className="space-y-4">
        <section className="dk-card p-4">
          <h2 className="dk-title mb-2 text-lg">Cast</h2>
          <ul className="space-y-2">
            {characters.map((c) => {
              const owner = players.find((p) => p.user_id === session.assignments[c.id]);
              return (
                <li key={c.id} className="flex items-center gap-2 text-sm">
                  <Avatar emoji={owner?.avatar ?? '🎭'} size={32} />
                  <span className="min-w-0 flex-1"><b>{c.name}</b><span className="block truncate text-xs text-ash">{owner?.name ?? 'Left the room'}{owner?.user_id === uid ? ' (you)' : ''}</span></span>
                </li>
              );
            })}
          </ul>
          {phase === 'ended' && <p className="mt-3 text-xs text-ash">Takes uploaded: {performers.filter((p) => uploaded.has(p)).length} of {performers.length}</p>}
        </section>
        <Chat className="h-72" messages={s.messages} myId={uid} onSend={(b) => api.sendMessage(room.id, b).catch((e) => { throw new Error(friendly(e)); })} />
        <Btn variant="ghost" className="w-full" onClick={() => void syncClock(5)}><RefreshCw size={14} /> Re-sync clock</Btn>
      </div>
    </div>
  );
}
