import { describe, it, expect } from 'vitest';
import { handle } from '../../src/server/handlers';
import type { Request } from '../../src/server/handlers';
import { MemoryStore } from './memoryStore';
import { specFor, autoFill, fixDistinct } from '../../src/features/challenges/specs';
import { specInputFor } from '../../src/features/game/SocialPanel';

const T0 = 1_800_000_000_000;
let clock = T0;
const call = (s: MemoryStore, u: string, r: Request) => handle(s, u, r, clock);
const ok = async (s: MemoryStore, u: string, r: Request) => {
  const res = await call(s, u, r);
  if (!res.ok) throw new Error(`${r.action}: ${res.error}`);
  return res.data as any;
};

async function lobby(n: number) {
  const s = new MemoryStore();
  const users = Array.from({ length: n }, (_, i) => `user-${i}`);
  const created = await ok(s, users[0]!, { action: 'create_room', name: 'Host', avatar: '🦁' });
  for (let i = 1; i < n; i++) await ok(s, users[i]!, { action: 'join_room', code: created.code, name: `P${i}`, avatar: '🐯' });
  return { s, users, roomId: created.roomId as string, code: created.code as string };
}

describe('rooms', () => {
  it('creates, joins by code, and enforces capacity, duplicates and names', async () => {
    const { s, roomId, code } = await lobby(3);
    expect(code).toMatch(/^[A-Z2-9]{5}$/);
    expect((await call(s, 'user-1', { action: 'join_room', code, name: 'Other', avatar: 'x' })).ok).toBe(true); // rejoin
    expect((await call(s, 'newbie', { action: 'join_room', code, name: 'p1', avatar: 'x' }))).toMatchObject({ ok: false, code: 'NAME_TAKEN' });
    expect((await call(s, 'newbie', { action: 'join_room', code: 'ZZZZZ', name: 'N', avatar: 'x' }))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect((await call(s, 'newbie', { action: 'join_room', code: 'bad', name: 'N', avatar: 'x' }))).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    for (let i = 3; i < 10; i++) await ok(s, `u${i}`, { action: 'join_room', code, name: `Q${i}`, avatar: 'x' });
    expect(await call(s, 'late', { action: 'join_room', code, name: 'Late', avatar: 'x' })).toMatchObject({ ok: false, code: 'ROOM_FULL' });
    expect(roomId).toBeTruthy();
  });
  it('strips markup from names', async () => {
    const s = new MemoryStore();
    const c = await ok(s, 'a', { action: 'create_room', name: '<b>Eve</b>', avatar: '🦁' });
    expect([...s.players.values()][0]!.name).toBe('bEve/b');
    expect(c.code).toBeTruthy();
  });
  it('only the host can start; needs 2 players; non-members are rejected', async () => {
    const solo = new MemoryStore();
    const c = await ok(solo, 'a', { action: 'create_room', name: 'A', avatar: 'x' });
    expect(await call(solo, 'a', { action: 'start_match', roomId: c.roomId })).toMatchObject({ ok: false, code: 'NOT_ENOUGH_PLAYERS' });
    const { s, roomId } = await lobby(3);
    expect(await call(s, 'user-1', { action: 'start_match', roomId })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    expect(await call(s, 'stranger', { action: 'start_match', roomId })).toMatchObject({ ok: false, code: 'NOT_A_MEMBER' });
    expect(await call(s, 'stranger', { action: 'submit', roomId, stageId: 'main', payload: {} })).toMatchObject({ ok: false, code: 'NOT_A_MEMBER' });
  });
  it('reassigns host and deletes empty rooms', async () => {
    const { s, users, roomId } = await lobby(2);
    await ok(s, users[0]!, { action: 'leave_room', roomId });
    expect(s.rooms.get(roomId)!.hostId).toBe(users[1]);
    await ok(s, users[1]!, { action: 'leave_room', roomId });
    expect(s.rooms.has(roomId)).toBe(false);
  });
  it('rate limits abusive callers', async () => {
    const s = new MemoryStore();
    s.rateMax = 3;
    for (let i = 0; i < 3; i++) expect((await call(s, 'spam', { action: 'ping' })).ok).toBe(true);
    expect(await call(s, 'spam', { action: 'ping' })).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
});

async function playOut(s: MemoryStore, users: string[], roomId: string, afk: string[] = []) {
  const room = s.rooms.get(roomId)!;
  let guard = 0;
  while (s.matches.get(room.matchId!)!.state.phase !== 'RESULTS' && guard++ < 3000) {
    for (const u of users) {
      if (afk.includes(u)) continue;
      await ok(s, u, { action: 'heartbeat', roomId });
      const v = s.viewFor(room.matchId!, u);
      if (v?.phase === 'CHALLENGE' && v.current?.stage && !v.current.submitted.includes(u)) {
        const r = specFor(specInputFor(v, u, v.me.secret)!);
        if (r.status === 'decide') {
          const res = await call(s, u, { action: 'submit', roomId, stageId: v.current.stage.id, payload: fixDistinct(r.spec, autoFill(r.spec)) });
          expect(res.ok, res.ok ? '' : res.error).toBe(true);
        }
      }
    }
    clock += 700;
    await ok(s, users.find((u) => !afk.includes(u))!, { action: 'advance', roomId });
  }
  return s.matches.get(room.matchId!)!.state;
}

describe('online match through the server handlers', () => {
  it('plays a full 4-player match, writes history, and never leaks private data', async () => {
    const { s, users, roomId } = await lobby(4);
    await ok(s, users[0]!, { action: 'start_match', roomId });
    const room = s.rooms.get(roomId)!;
    expect(room.status).toBe('playing');
    // Views: each player sees their own objective only.
    const matchId = room.matchId!;
    const state = s.matches.get(matchId)!.state;
    for (const u of users) {
      const raw = JSON.stringify(s.viewFor(matchId, u));
      for (const other of users.filter((x) => x !== u)) {
        const otherObj = state.players[other]!.objectiveId;
        const mine = state.players[u]!.objectiveId;
        if (otherObj !== mine) expect(raw).not.toContain(`"id":"${otherObj}"`);
      }
      expect(raw).not.toContain('"seed"');
    }
    const final = await playOut(s, users, roomId);
    expect(final.phase).toBe('RESULTS');
    expect(s.rooms.get(roomId)!.status).toBe('finished');
    expect(s.history).toHaveLength(4);
    expect(s.history.filter((h) => h.won)).toHaveLength(1);
    // Rematch returns to the lobby with the same players.
    expect(await call(s, users[1]!, { action: 'rematch', roomId })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    await ok(s, users[0]!, { action: 'rematch', roomId });
    expect(s.rooms.get(roomId)).toMatchObject({ status: 'lobby', matchId: null });
    await ok(s, users[0]!, { action: 'start_match', roomId });
    expect(s.rooms.get(roomId)!.status).toBe('playing');
  }, 60_000);

  it('rejects duplicate and invalid submissions server-side', async () => {
    const { s, users, roomId } = await lobby(3);
    await ok(s, users[0]!, { action: 'start_match', roomId });
    const room = s.rooms.get(roomId)!;
    // advance into CHALLENGE
    let guard = 0;
    while (s.matches.get(room.matchId!)!.state.phase !== 'CHALLENGE' && guard++ < 20) {
      for (const u of users) await ok(s, u, { action: 'heartbeat', roomId });
      clock = Math.max(clock + 100, s.matches.get(room.matchId!)!.state.phaseDeadline ?? clock);
      await ok(s, users[0]!, { action: 'advance', roomId });
    }
    const v = s.viewFor(room.matchId!, users[0]!);
    const stage = v.current.stage.id;
    const bad = await call(s, users[0]!, { action: 'submit', roomId, stageId: stage, payload: { evil: true } });
    expect(bad.ok).toBe(false);
    const wrongStage = await call(s, users[0]!, { action: 'submit', roomId, stageId: 'nope', payload: {} });
    expect(wrongStage).toMatchObject({ ok: false, code: 'WRONG_STAGE' });
    const r = specFor(specInputFor(v, users[0]!, v.me.secret)!);
    if (r.status === 'decide') {
      const payload = fixDistinct(r.spec, autoFill(r.spec));
      expect((await call(s, users[0]!, { action: 'submit', roomId, stageId: stage, payload })).ok).toBe(true);
      expect(await call(s, users[0]!, { action: 'submit', roomId, stageId: stage, payload })).toMatchObject({ ok: false, code: 'DUPLICATE_SUBMISSION' });
    }
  });

  it('finishes the match even if a player goes AFK (disconnect handling)', async () => {
    const { s, users, roomId } = await lobby(3);
    await ok(s, users[0]!, { action: 'start_match', roomId });
    const final = await playOut(s, users, roomId, [users[2]!]);
    expect(final.phase).toBe('RESULTS');
    expect(['disconnected', 'left']).toContain(final.players[users[2]!]!.connection);
  }, 60_000);

  it('a disconnected player can reconnect with a heartbeat', async () => {
    const { s, users, roomId } = await lobby(3);
    await ok(s, users[0]!, { action: 'start_match', roomId });
    const room = s.rooms.get(roomId)!;
    clock += 60_000; // nobody heartbeated
    await ok(s, users[0]!, { action: 'heartbeat', roomId });
    await ok(s, users[0]!, { action: 'advance', roomId });
    expect(s.matches.get(room.matchId!)!.state.players[users[1]!]!.connection).not.toBe('connected');
    await ok(s, users[1]!, { action: 'heartbeat', roomId });
    expect(s.matches.get(room.matchId!)!.state.players[users[1]!]!.connection).toBe('connected');
  });
});
