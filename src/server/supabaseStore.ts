// Supabase-backed Store for the authoritative game server (runs in a Vercel function).
// Receives an already-constructed service-role client; the key itself is read only from the server environment.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Store } from './handlers';

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string) => new Date(s).getTime();
const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

const roomOf = (r: any) => ({ id: r.id, code: r.code, hostId: r.host_id, status: r.status, maxPlayers: r.max_players, matchId: r.match_id });
const playerOf = (p: any) => ({ roomId: p.room_id, userId: p.user_id, name: p.name, avatar: p.avatar, joinedAt: ms(p.joined_at), lastSeen: ms(p.last_seen) });

export function makeStore(admin: SupabaseClient): Store {
  return {
  async rateOk(userId: string) {
    const { data, error } = await admin.rpc('check_rate', { p_user: userId, p_max: 60, p_window_secs: 10 });
    if (error) throw new Error(error.message);
    return data === true;
  },
  async getRoom(id: string) {
    const r = must(await admin.from('rooms').select('*').eq('id', id).maybeSingle());
    return r ? roomOf(r) : null;
  },
  async getRoomByCode(code: string) {
    const r = must(await admin.from('rooms').select('*').eq('code', code).maybeSingle());
    return r ? roomOf(r) : null;
  },
  async insertRoom(room: any) {
    const { error } = await admin.from('rooms').insert({ id: room.id, code: room.code, host_id: room.hostId, status: room.status, max_players: room.maxPlayers, match_id: room.matchId });
    if (error) {
      if (error.code === '23505') return false;
      throw new Error(error.message);
    }
    return true;
  },
  async updateRoom(id: string, patch: any) {
    const row: Record<string, unknown> = { updated_at: iso(Date.now()) };
    if (patch.hostId !== undefined) row.host_id = patch.hostId;
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.matchId !== undefined) row.match_id = patch.matchId;
    must(await admin.from('rooms').update(row).eq('id', id));
  },
  async listPlayers(roomId: string) {
    return (must(await admin.from('room_players').select('*').eq('room_id', roomId)) as any[]).map(playerOf);
  },
  async upsertPlayer(p: any) {
    must(await admin.from('room_players').upsert({ room_id: p.roomId, user_id: p.userId, name: p.name, avatar: p.avatar, joined_at: iso(p.joinedAt), last_seen: iso(p.lastSeen) }));
  },
  async removePlayer(roomId: string, userId: string) {
    must(await admin.from('room_players').delete().eq('room_id', roomId).eq('user_id', userId));
  },
  async touchPlayer(roomId: string, userId: string, now: number) {
    must(await admin.from('room_players').update({ last_seen: iso(now) }).eq('room_id', roomId).eq('user_id', userId));
  },
  async deleteRoom(id: string) {
    must(await admin.from('rooms').delete().eq('id', id));
  },
  async getMatch(id: string) {
    const m = must(await admin.from('matches').select('id, room_id, state, version').eq('id', id).maybeSingle()) as any;
    return m ? { id: m.id, roomId: m.room_id, state: m.state, version: m.version } : null;
  },
  async insertMatch(roomId: string, state: any) {
    const m = must(await admin.from('matches').insert({ room_id: roomId, state, version: state.version, phase: state.phase, phase_deadline: state.phaseDeadline ? iso(state.phaseDeadline) : null }).select('id').single()) as any;
    return m.id as string;
  },
  async saveMatch(id: string, expected: number, state: any) {
    const { data, error } = await admin
      .from('matches')
      .update({ state, version: state.version, phase: state.phase, phase_deadline: state.phaseDeadline ? iso(state.phaseDeadline) : null, updated_at: iso(Date.now()), completed_at: state.phase === 'RESULTS' ? iso(Date.now()) : null })
      .eq('id', id)
      .eq('version', expected)
      .select('id');
    if (error) throw new Error(error.message);
    return (data ?? []).length === 1;
  },
  async writeViews(matchId: string, rows: any[]) {
    must(await admin.from('player_views').upsert(rows.map((r) => ({ match_id: matchId, user_id: r.userId, version: r.version, view: r.view, server_now: r.serverNow, updated_at: iso(Date.now()) }))));
  },
  async writeHistory(rows: any[]) {
    must(await admin.from('match_history').upsert(rows.map((r) => ({ match_id: r.matchId, user_id: r.userId, name: r.name, rank: r.rank, score: r.score, coins: r.coins, total: r.total, objective: r.objective, objective_completed: r.objectiveCompleted, won: r.won, player_count: r.playerCount }))));
  },
  } as unknown as Store;
}
