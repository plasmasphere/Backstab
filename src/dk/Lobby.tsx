import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Crown, Link2, LogOut, MicOff, UserX } from 'lucide-react';
import { api, friendly } from './api';
import { go } from './router';
import { sb } from './supabase';
import { Avatar, Btn, Chat, ErrorLine, MicTest } from './ui/Common';
import type { Mode, Player, Room, Scene } from './types';
import type { RoomState } from './useRoom';

export function Lobby({ s, uid }: { s: RoomState & { room: Room }; uid: string }) {
  const { room, players } = s;
  const isHost = room.host_id === uid;
  const me = players.find((p) => p.user_id === uid);
  const [modes, setModes] = useState<Mode[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    void sb().from('dk_modes').select('*').order('sort').then(({ data }) => setModes((data as Mode[] | null) ?? []));
    void sb().from('dk_scenes').select('*').eq('status', 'published').order('title').then(({ data }) => setScenes((data as Scene[] | null) ?? []));
  }, []);

  const link = `${window.location.origin}${window.location.pathname}#/join/${room.code}`;
  const copy = async (what: 'code' | 'link') => {
    try { await navigator.clipboard.writeText(what === 'code' ? room.code : link); setCopied(what); setTimeout(() => setCopied(null), 1500); } catch { setErr('Copy failed. Select the text and copy it manually.'); }
  };
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr(friendly(e)); } setBusy(false); };

  const visible = useMemo(() => scenes.filter((x) => !room.mode || room.mode === 'random_chaos' || x.mode_ids.includes(room.mode)), [scenes, room.mode]);
  const allReady = players.every((p) => p.ready || p.user_id === room.host_id);
  const modeName = modes.find((m) => m.id === room.mode)?.name ?? room.mode ?? '';

  return (
    <div className="grid gap-5 pt-4 lg:grid-cols-[1.2fr_1fr]">
      <div className="space-y-5">
        <section className="dk-card p-5">
          <p className="text-xs uppercase tracking-[0.25em] text-gold">Room code</p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <span className="dk-title text-5xl tracking-[0.25em]" aria-label={`Room code ${room.code.split('').join(' ')}`}>{room.code}</span>
            <Btn variant="ghost" onClick={() => void copy('code')}>{copied === 'code' ? <Check size={16} /> : <Copy size={16} />} Copy code</Btn>
            <Btn variant="ghost" onClick={() => void copy('link')}>{copied === 'link' ? <Check size={16} /> : <Link2 size={16} />} Copy invite link</Btn>
          </div>
          <p className="mt-2 text-sm text-ash">{players.length} of {room.max_players} players · {modeName}</p>
        </section>

        <section className="dk-card p-5">
          <h2 className="dk-title mb-3 text-lg">Players</h2>
          <ul className="space-y-2">
            {players.map((p: Player) => {
              const online = Date.now() - new Date(p.last_seen).getTime() < 30_000;
              return (
                <li key={p.user_id} className="flex items-center gap-3 rounded-xl bg-black/25 p-2">
                  <Avatar emoji={p.avatar} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1 truncate font-bold">{p.name}{p.user_id === room.host_id && <Crown size={14} className="text-gold" aria-label="Host" />}{p.user_id === uid && <span className="text-xs font-normal text-ash">(you)</span>}</p>
                    <p className="text-xs text-ash">{online ? 'Connected' : 'Reconnecting…'}{p.muted ? ' · chat muted' : ''}</p>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-xs font-bold ${p.ready || p.user_id === room.host_id ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-ash'}`}>{p.user_id === room.host_id ? 'Host' : p.ready ? 'Ready' : 'Not ready'}</span>
                  {isHost && p.user_id !== uid && (
                    <>
                      <button className="rounded-lg p-2 hover:bg-white/10" aria-label={p.muted ? `Unmute ${p.name} in chat` : `Mute ${p.name} in chat`} onClick={() => void run(() => api.setMuted(room.id, p.user_id, !p.muted))}><MicOff size={16} className={p.muted ? 'text-blood' : 'text-ash'} /></button>
                      <button className="rounded-lg p-2 hover:bg-white/10" aria-label={`Remove ${p.name}`} onClick={() => void run(() => api.kick(room.id, p.user_id))}><UserX size={16} className="text-blood" /></button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {isHost && (
          <section className="dk-card space-y-3 p-5">
            <h2 className="dk-title text-lg">Room settings</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm"><span className="text-ash">Game mode</span>
                <select className="dk-input" value={room.mode ?? 'random_chaos'} onChange={(e) => void run(() => api.updateRoom(room.id, e.target.value, null, room.max_players, room.settings))}>
                  {modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-sm"><span className="text-ash">Scene</span>
                <select className="dk-input" value={room.scene_id ?? ''} onChange={(e) => void run(() => api.updateRoom(room.id, room.mode ?? 'random_chaos', e.target.value || null, room.max_players, room.settings))}>
                  <option value="">Random for this mode</option>
                  {visible.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-sm sm:col-span-2"><span className="text-ash">Max players: {room.max_players}</span>
                <input type="range" min={Math.max(2, players.length)} max={10} value={room.max_players} className="w-full accent-orange-500" onChange={(e) => void run(() => api.updateRoom(room.id, room.mode ?? 'random_chaos', room.scene_id, Number(e.target.value), room.settings))} />
              </label>
            </div>
          </section>
        )}
        {!isHost && room.scene_id && <p className="dk-card p-3 text-sm text-ash">Host picked: <b className="text-ivory">{scenes.find((x) => x.id === room.scene_id)?.title ?? 'a scene'}</b></p>}
      </div>

      <div className="space-y-5">
        <section className="dk-card space-y-3 p-5">
          <h2 className="dk-title text-lg">Get ready</h2>
          <MicTest />
          <ErrorLine text={err} />
          {!isHost && (
            <Btn className="w-full" disabled={busy || !me} onClick={() => void run(() => api.setReady(room.id, !me?.ready))}>{me?.ready ? 'Ready. Tap to undo' : "I'm ready"}</Btn>
          )}
          {isHost && (
            <Btn className="w-full" disabled={busy || players.length < 2 || !allReady} onClick={() => void run(() => api.startSession(room.id))}>
              {players.length < 2 ? 'Waiting for players' : allReady ? 'Start the scene' : 'Waiting for everyone to be ready'}
            </Btn>
          )}
          <Btn variant="ghost" className="w-full" onClick={() => void api.leaveRoom(room.id).finally(() => go('/'))}><LogOut size={16} /> Leave room</Btn>
        </section>
        <Chat className="h-80" messages={s.messages} myId={uid} onSend={(b) => api.sendMessage(room.id, b).catch((e) => { throw new Error(friendly(e)); })} />
      </div>
    </div>
  );
}
