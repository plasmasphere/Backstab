import { useCallback, useEffect, useRef, useState } from 'react';
import { sb } from './supabase';
import { api } from './api';
import type { Character, Line, Message, Player, Room, Scene, Session, Track } from './types';

export interface RoomState {
  loading: boolean;
  room: Room | null;
  players: Player[];
  messages: Message[];
  session: Session | null;
  tracks: Track[];
  scene: Scene | null;
  characters: Character[];
  lines: Line[];
  connected: boolean;
  notMember: boolean;
}
const EMPTY: RoomState = { loading: true, room: null, players: [], messages: [], session: null, tracks: [], scene: null, characters: [], lines: [], connected: false, notMember: false };

/** Loads a room and keeps it fresh: Realtime pushes changes, and a light poll covers dropped connections. */
export function useRoom(roomId: string, uid: string): RoomState & { refresh: () => void } {
  const [state, setState] = useState<RoomState>(EMPTY);
  const sceneCache = useRef<{ id: string; scene: Scene | null; characters: Character[]; lines: Line[] } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    const c = sb();
    const [r, p, m, s, t] = await Promise.all([
      c.from('rooms').select('*').eq('id', roomId).maybeSingle(),
      c.from('room_players').select('*').eq('room_id', roomId).order('joined_at'),
      c.from('dk_messages').select('*').eq('room_id', roomId).order('id', { ascending: false }).limit(100),
      c.from('dk_sessions').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(1),
      c.from('dk_tracks').select('*').eq('room_id', roomId),
    ]);
    if (!alive.current) return;
    const room = (r.data as Room | null) ?? null;
    const players = (p.data as Player[] | null) ?? [];
    const session = ((s.data as Session[] | null) ?? [])[0] ?? null;
    const sceneId = session && room?.status !== 'lobby' ? session.scene_id : (room?.scene_id ?? null);
    if (sceneId && sceneCache.current?.id !== sceneId) {
      const [sc, ch, ln] = await Promise.all([
        c.from('dk_scenes').select('*').eq('id', sceneId).maybeSingle(),
        c.from('dk_characters').select('*').eq('scene_id', sceneId).order('sort'),
        c.from('dk_lines').select('*').eq('scene_id', sceneId).order('start_ms'),
      ]);
      sceneCache.current = { id: sceneId, scene: (sc.data as Scene | null) ?? null, characters: (ch.data as Character[] | null) ?? [], lines: (ln.data as Line[] | null) ?? [] };
    } else if (!sceneId) sceneCache.current = null;
    if (!alive.current) return;
    setState((prev) => ({
      loading: false,
      room,
      players,
      messages: ((m.data as Message[] | null) ?? []).slice().reverse(),
      session: room?.status === 'lobby' && session?.status === 'done' ? null : session,
      tracks: ((t.data as Track[] | null) ?? []).filter((x) => !session || x.session_id === session.id),
      scene: sceneCache.current?.scene ?? null,
      characters: sceneCache.current?.characters ?? [],
      lines: sceneCache.current?.lines ?? [],
      connected: prev.connected,
      notMember: !room || !players.some((x) => x.user_id === uid),
    }));
  }, [roomId, uid]);

  const refresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void load().catch(() => {}), 120);
  }, [load]);

  useEffect(() => {
    alive.current = true;
    void load().catch(() => setState((s) => ({ ...s, loading: false })));
    const ch = sb().channel(`dk-${roomId}`);
    for (const [table, col] of [['rooms', 'id'], ['room_players', 'room_id'], ['dk_messages', 'room_id'], ['dk_sessions', 'room_id'], ['dk_tracks', 'room_id']] as const) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `${col}=eq.${roomId}` }, refresh);
    }
    ch.subscribe((status) => { if (alive.current) setState((s) => ({ ...s, connected: status === 'SUBSCRIBED' })); });
    const poll = setInterval(() => { if (!document.hidden) void load().catch(() => {}); }, 4000);
    const beat = setInterval(() => { void api.heartbeat(roomId).catch(() => {}); }, 10_000);
    void api.heartbeat(roomId).catch(() => {});
    return () => {
      alive.current = false;
      clearInterval(poll);
      clearInterval(beat);
      if (timer.current) clearTimeout(timer.current);
      void sb().removeChannel(ch);
    };
  }, [roomId, load, refresh]);

  return { ...state, refresh };
}
