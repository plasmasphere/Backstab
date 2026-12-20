import type { MatchState, Outcome, PlayerId, AbilityId, AllianceKind } from '../types';
import {
  createMatch, tick, submitAction, useAbilityAction, suggestDecision, nominate, proposeAlliance, respondAlliance,
  setConnection, getPrivateView, generateSeed, DEFAULT_CONFIG,
} from '../engine';

/**
 * Server-side game service. Pure logic over a `Store` interface, so it runs
 * unchanged in the Supabase Edge Function (Postgres store) and in tests
 * (in-memory store). It is the only code allowed to touch full MatchState.
 */

export interface RoomRow { id: string; code: string; hostId: string; status: 'lobby' | 'playing' | 'finished' | 'closed'; maxPlayers: number; matchId: string | null }
export interface RoomPlayerRow { roomId: string; userId: string; name: string; avatar: string; joinedAt: number; lastSeen: number }
export interface MatchRow { id: string; roomId: string; state: MatchState; version: number }
export interface HistoryRow { matchId: string; userId: string; name: string; rank: number; score: number; coins: number; total: number; objective: string; objectiveCompleted: boolean; won: boolean; playerCount: number }

export interface Store {
  rateOk(userId: string): Promise<boolean>;
  getRoom(id: string): Promise<RoomRow | null>;
  getRoomByCode(code: string): Promise<RoomRow | null>;
  /** Insert; returns false if the code is already taken. */
  insertRoom(room: RoomRow): Promise<boolean>;
  updateRoom(id: string, patch: Partial<Omit<RoomRow, 'id'>>): Promise<void>;
  listPlayers(roomId: string): Promise<RoomPlayerRow[]>;
  upsertPlayer(p: RoomPlayerRow): Promise<void>;
  removePlayer(roomId: string, userId: string): Promise<void>;
  touchPlayer(roomId: string, userId: string, now: number): Promise<void>;
  deleteRoom(id: string): Promise<void>;
  getMatch(id: string): Promise<MatchRow | null>;
  insertMatch(roomId: string, state: MatchState): Promise<string>;
  /** Optimistic write: succeeds only if the stored version equals `expected`. */
  saveMatch(id: string, expected: number, state: MatchState): Promise<boolean>;
  writeViews(matchId: string, rows: Array<{ userId: string; version: number; view: unknown; serverNow: number }>): Promise<void>;
  writeHistory(rows: HistoryRow[]): Promise<void>;
}

export type Request =
  | { action: 'ping' }
  | { action: 'create_room'; name: string; avatar: string }
  | { action: 'join_room'; code: string; name: string; avatar: string }
  | { action: 'leave_room'; roomId: string }
  | { action: 'start_match'; roomId: string }
  | { action: 'heartbeat'; roomId: string }
  | { action: 'advance'; roomId: string }
  | { action: 'submit'; roomId: string; stageId: string; payload: unknown; key?: string }
  | { action: 'ability'; roomId: string; ability: AbilityId; target: string | null }
  | { action: 'suggest'; roomId: string; to: string; payload: unknown }
  | { action: 'nominate'; roomId: string; target: string }
  | { action: 'propose_alliance'; roomId: string; members: string[]; kind: AllianceKind; target?: string }
  | { action: 'respond_alliance'; roomId: string; allianceId: string; accept: boolean }
  | { action: 'rematch'; roomId: string };

export type Response = { ok: true; now: number; data?: unknown } | { ok: false; now: number; error: string; code: string };

class Fail extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const fail = (code: string, msg: string): never => { throw new Fail(code, msg); };

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PRESENCE_GRACE_MS = 25_000;
export const MAX_ACTIVE_NAME = 24;

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
const uuidLike = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;

function randomCode(): string {
  const bytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export async function handle(store: Store, userId: string, req: Request, now: number): Promise<Response> {
  try {
    if (!(await store.rateOk(userId))) return { ok: false, now, code: 'RATE_LIMITED', error: 'Too many requests. Slow down.' };
    const data = await dispatch(store, userId, req, now);
    return { ok: true, now, data };
  } catch (e) {
    if (e instanceof Fail) return { ok: false, now, code: e.code, error: e.message };
    return { ok: false, now, code: 'INTERNAL', error: 'Something went wrong.' };
  }
}

async function dispatch(store: Store, userId: string, req: Request, now: number): Promise<unknown> {
  const r = req as Record<string, unknown>;
  switch (req.action) {
    case 'ping':
      return {};
    case 'create_room': {
      const name = str(req.name, MAX_ACTIVE_NAME);
      const avatar = str(req.avatar, 32);
      if (!name || !avatar) fail('INVALID_INPUT', 'Pick a name and avatar.');
      for (let i = 0; i < 8; i++) {
        const room: RoomRow = { id: globalThis.crypto.randomUUID(), code: randomCode(), hostId: userId, status: 'lobby', maxPlayers: DEFAULT_CONFIG.maxPlayers, matchId: null };
        if (await store.insertRoom(room)) {
          await store.upsertPlayer({ roomId: room.id, userId, name, avatar, joinedAt: now, lastSeen: now });
          return { roomId: room.id, code: room.code };
        }
      }
      return fail('INTERNAL', 'Could not allocate a room code.');
    }
    case 'join_room': {
      const code = str(req.code, 5).toUpperCase();
      const name = str(req.name, MAX_ACTIVE_NAME);
      const avatar = str(req.avatar, 32);
      if (!/^[A-Z0-9]{5}$/.test(code)) fail('INVALID_INPUT', 'Room codes are 5 letters/numbers.');
      if (!name || !avatar) fail('INVALID_INPUT', 'Pick a name and avatar.');
      const room = await store.getRoomByCode(code);
      if (!room || room.status === 'closed') return fail('NOT_FOUND', 'No room with that code.');
      const players = await store.listPlayers(room.id);
      const existing = players.find((p) => p.userId === userId);
      if (existing) {
        await store.touchPlayer(room.id, userId, now);
        return { roomId: room.id, code: room.code, rejoined: true };
      }
      if (room.status !== 'lobby') fail('ROOM_STARTED', 'That match has already started.');
      if (players.length >= room.maxPlayers) fail('ROOM_FULL', 'That room is full.');
      if (players.some((p) => p.name.toLowerCase() === name.toLowerCase())) fail('NAME_TAKEN', 'That name is taken in this room.');
      await store.upsertPlayer({ roomId: room.id, userId, name, avatar, joinedAt: now, lastSeen: now });
      return { roomId: room.id, code: room.code };
    }
    case 'leave_room': {
      const { room, players } = await member(store, userId, r.roomId);
      if (room.status === 'lobby' || room.status === 'finished') {
        await store.removePlayer(room.id, userId);
        const rest = players.filter((p) => p.userId !== userId).sort((a, b) => a.joinedAt - b.joinedAt);
        if (rest.length === 0) await store.deleteRoom(room.id);
        else if (room.hostId === userId) await store.updateRoom(room.id, { hostId: (rest[0] as RoomPlayerRow).userId });
        return {};
      }
      if (room.matchId) await mutateMatch(store, room, now, (s) => setConnection(s, userId, 'left', now));
      return {};
    }
    case 'heartbeat': {
      const { room } = await member(store, userId, r.roomId);
      await store.touchPlayer(room.id, userId, now);
      if (room.status === 'playing' && room.matchId) await presence(store, room, now);
      return {};
    }
    case 'start_match': {
      const { room, players } = await member(store, userId, r.roomId);
      if (room.hostId !== userId) fail('NOT_HOST', 'Only the host can start the match.');
      if (room.status !== 'lobby') fail('WRONG_STATE', 'The match is already running.');
      if (players.length < DEFAULT_CONFIG.minPlayers) fail('NOT_ENOUGH_PLAYERS', 'You need at least 2 players.');
      const ordered = [...players].sort((a, b) => a.joinedAt - b.joinedAt);
      const out = createMatch({ matchId: room.id, seed: generateSeed(), players: ordered.map((p) => ({ id: p.userId, name: p.name, avatar: p.avatar })), now });
      if (!out.ok) return fail('INVALID_INPUT', out.error.message);
      const matchId = await store.insertMatch(room.id, out.state);
      await store.updateRoom(room.id, { status: 'playing', matchId });
      await publish(store, { ...room, matchId }, matchId, out.state, now);
      return { matchId };
    }
    case 'advance': {
      const { room } = await member(store, userId, r.roomId);
      if (room.status !== 'playing' || !room.matchId) return {};
      await presence(store, room, now);
      return {};
    }
    case 'submit':
      return act(store, userId, r.roomId, now, (s) => submitAction(s, { playerId: userId, stageId: String(r.stageId), payload: r.payload, key: typeof r.key === 'string' ? r.key.slice(0, 64) : undefined }, now));
    case 'ability':
      return act(store, userId, r.roomId, now, (s) => useAbilityAction(s, userId, r.ability as AbilityId, r.target === null ? null : uuidLike(r.target) ? r.target : null, now));
    case 'suggest':
      return act(store, userId, r.roomId, now, (s) => suggestDecision(s, userId, String(r.to), r.payload, now));
    case 'nominate':
      return act(store, userId, r.roomId, now, (s) => nominate(s, userId, String(r.target), now));
    case 'propose_alliance':
      return act(store, userId, r.roomId, now, (s) => proposeAlliance(s, userId, Array.isArray(r.members) ? r.members.map(String) : [], r.kind as AllianceKind, typeof r.target === 'string' ? r.target : undefined, now));
    case 'respond_alliance':
      return act(store, userId, r.roomId, now, (s) => respondAlliance(s, userId, String(r.allianceId), r.accept === true, now));
    case 'rematch': {
      const { room } = await member(store, userId, r.roomId);
      if (room.hostId !== userId) fail('NOT_HOST', 'Only the host can start a rematch.');
      if (!room.matchId || (room.status !== 'finished' && room.status !== 'playing')) fail('WRONG_STATE', 'The match is not finished.');
      const m = await store.getMatch(room.matchId as string);
      if (!m || m.state.phase !== 'RESULTS') return fail('WRONG_STATE', 'The match is not finished.');
      // Drop anyone who left or is gone, then back to the lobby.
      const players = await store.listPlayers(room.id);
      for (const p of players) if (m.state.players[p.userId]?.connection === 'left') await store.removePlayer(room.id, p.userId);
      await store.updateRoom(room.id, { status: 'lobby', matchId: null });
      return {};
    }
    default:
      return fail('INVALID_INPUT', 'Unknown action.');
  }
}

async function member(store: Store, userId: string, roomId: unknown): Promise<{ room: RoomRow; players: RoomPlayerRow[] }> {
  if (!uuidLike(roomId)) return fail('INVALID_INPUT', 'Missing room.');
  const room = await store.getRoom(roomId);
  if (!room) return fail('NOT_FOUND', 'Room not found.');
  const players = await store.listPlayers(roomId);
  if (!players.some((p) => p.userId === userId)) return fail('NOT_A_MEMBER', 'You are not in this room.');
  return { room, players };
}

async function act(store: Store, userId: string, roomId: unknown, now: number, fn: (s: MatchState) => Outcome): Promise<unknown> {
  const { room } = await member(store, userId, roomId);
  if (room.status !== 'playing' || !room.matchId) return fail('WRONG_STATE', 'No match is running.');
  const res = await mutateMatch(store, room, now, fn);
  if (!res.ok) return fail(res.error.code, res.error.message);
  return {};
}

/** Load → apply → optimistic save (retry on conflict) → publish per-player views. */
async function mutateMatch(store: Store, room: RoomRow, now: number, fn: (s: MatchState) => Outcome): Promise<Outcome> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const m = await store.getMatch(room.matchId as string);
    if (!m) return fail('NOT_FOUND', 'Match not found.');
    const out = fn(m.state);
    if (!out.ok || out.noop) return out;
    if (await store.saveMatch(m.id, m.version, out.state)) {
      await publish(store, room, m.id, out.state, now);
      return out;
    }
  }
  return fail('CONFLICT', 'The game is busy, try again.');
}

/** Presence + clock: mark stale players disconnected, fresh ones connected, then tick. */
async function presence(store: Store, room: RoomRow, now: number): Promise<void> {
  const seen = new Map((await store.listPlayers(room.id)).map((p) => [p.userId, p.lastSeen]));
  await mutateMatch(store, room, now, (s) => {
    let cur = s;
    let changed = false;
    for (const id of s.playerOrder) {
      const p = cur.players[id];
      if (!p || p.connection === 'left') continue;
      const fresh = now - (seen.get(id) ?? 0) < PRESENCE_GRACE_MS;
      const want = fresh ? 'connected' : 'disconnected';
      if (p.connection !== want && (want === 'disconnected' || p.connection === 'disconnected')) {
        const o = setConnection(cur, id, want, now);
        if (o.ok && !o.noop) { cur = o.state; changed = true; }
      }
    }
    const t = tick(cur, now);
    if (t.ok && !t.noop) return t;
    if (changed) return { ok: true, state: cur, events: [] } as Outcome;
    return { ok: true, state: cur, events: [], noop: true } as Outcome;
  });
}

async function publish(store: Store, room: RoomRow, matchId: string, state: MatchState, now: number): Promise<void> {
  const rows = state.playerOrder.map((id) => ({ userId: id as PlayerId, version: state.version, view: getPrivateView(state, id), serverNow: now }));
  await store.writeViews(matchId, rows);
  if (state.phase === 'RESULTS' && room.status === 'playing') {
    await store.updateRoom(room.id, { status: 'finished' });
    room.status = 'finished';
    const f = state.final;
    if (f) {
      await store.writeHistory(
        f.ranking.map((r) => ({
          matchId, userId: r.playerId, name: state.players[r.playerId]?.name ?? '?', rank: r.rank, score: r.score, coins: r.coins, total: r.total,
          objective: r.objectiveId, objectiveCompleted: r.objectiveCompleted, won: f.winners.includes(r.playerId), playerCount: state.playerOrder.length,
        })),
      );
    }
  }
}
