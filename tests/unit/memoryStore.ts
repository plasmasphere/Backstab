import type { Store, RoomRow, RoomPlayerRow, MatchRow, HistoryRow } from '../../src/server/handlers';
import type { MatchState } from '../../src/types';

export class MemoryStore implements Store {
  rooms = new Map<string, RoomRow>();
  players = new Map<string, RoomPlayerRow>();
  matches = new Map<string, MatchRow>();
  views = new Map<string, { version: number; view: any; serverNow: number }>();
  history: HistoryRow[] = [];
  hits = new Map<string, number>();
  rateMax = Infinity;
  private k = (a: string, b: string) => `${a}|${b}`;
  async rateOk(u: string) { const n = (this.hits.get(u) ?? 0) + 1; this.hits.set(u, n); return n <= this.rateMax; }
  async getRoom(id: string) { const r = this.rooms.get(id); return r ? { ...r } : null; }
  async getRoomByCode(code: string) { for (const r of this.rooms.values()) if (r.code === code) return { ...r }; return null; }
  async insertRoom(room: RoomRow) { if ([...this.rooms.values()].some((r) => r.code === room.code)) return false; this.rooms.set(room.id, { ...room }); return true; }
  async updateRoom(id: string, patch: Partial<RoomRow>) { const r = this.rooms.get(id); if (r) Object.assign(r, patch); }
  async listPlayers(roomId: string) { return [...this.players.values()].filter((p) => p.roomId === roomId).map((p) => ({ ...p })); }
  async upsertPlayer(p: RoomPlayerRow) { this.players.set(this.k(p.roomId, p.userId), { ...p }); }
  async removePlayer(roomId: string, userId: string) { this.players.delete(this.k(roomId, userId)); }
  async touchPlayer(roomId: string, userId: string, now: number) { const p = this.players.get(this.k(roomId, userId)); if (p) p.lastSeen = now; }
  async deleteRoom(id: string) { this.rooms.delete(id); for (const key of [...this.players.keys()]) if (key.startsWith(id + '|')) this.players.delete(key); }
  async getMatch(id: string) { const m = this.matches.get(id); return m ? { ...m, state: structuredClone(m.state) } : null; }
  async insertMatch(roomId: string, state: MatchState) { const id = `m${this.matches.size + 1}`; this.matches.set(id, { id, roomId, state: structuredClone(state), version: state.version }); return id; }
  async saveMatch(id: string, expected: number, state: MatchState) { const m = this.matches.get(id); if (!m || m.version !== expected) return false; m.state = structuredClone(state); m.version = state.version; return true; }
  async writeViews(matchId: string, rows: Array<{ userId: string; version: number; view: unknown; serverNow: number }>) { for (const r of rows) this.views.set(this.k(matchId, r.userId), { version: r.version, view: JSON.parse(JSON.stringify(r.view)), serverNow: r.serverNow }); }
  async writeHistory(rows: HistoryRow[]) { this.history.push(...rows); }
  viewFor(matchId: string, userId: string) { return this.views.get(this.k(matchId, userId))?.view; }
}
