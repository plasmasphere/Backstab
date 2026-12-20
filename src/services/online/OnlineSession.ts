import { createClient } from '@supabase/supabase-js';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { AbilityId, AllianceKind, PlayerId } from '../../types';
import type { PrivateView } from '../../engine';
import type { ActionResult, GameClient } from '../client';

export interface LobbyPlayer { userId: string; name: string; avatar: string; joinedAt: number }
export interface RoomSnapshot {
  roomId: string | null;
  code: string | null;
  hostId: string | null;
  status: 'lobby' | 'playing' | 'finished' | 'closed' | null;
  matchId: string | null;
  players: LobbyPlayer[];
  connected: boolean;
  fatal: string | null;
}

interface ServerResponse { ok: boolean; now?: number; error?: string; code?: string; data?: any }

const EMPTY: RoomSnapshot = { roomId: null, code: null, hostId: null, status: null, matchId: null, players: [], connected: false, fatal: null };

/**
 * ONLINE MODE. Talks only to the `game` Edge Function (actions) and Supabase Realtime/RLS (reads of
 * this player's own redacted view and room membership). No game logic runs here.
 */
export class OnlineSession implements GameClient {
  readonly mode = 'online' as const;
  readonly myId: PlayerId;
  private sb: SupabaseClient;
  private listeners = new Set<() => void>();
  private view: PrivateView | null = null;
  private snap: RoomSnapshot = EMPTY;
  private offset = 0;
  private channel: RealtimeChannel | null = null;
  private timers: Array<ReturnType<typeof setInterval>> = [];
  private lastAdvance = 0;
  private lastBeat = 0;
  private advanceJitter = Math.floor(Math.random() * 900);
  private onExit: (() => void) | null = null;
  private disposed = false;

  private constructor(sb: SupabaseClient, userId: string) {
    this.sb = sb;
    this.myId = userId;
  }

  static async connect(url: string, key: string): Promise<OnlineSession> {
    const sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
    const existing = await sb.auth.getSession();
    let user = existing.data.session?.user ?? null;
    if (!user) {
      const { data, error } = await sb.auth.signInAnonymously();
      if (error || !data.user) {
        throw new Error(
          /anonymous/i.test(error?.message ?? '')
            ? 'Anonymous sign-ins are disabled for this Supabase project. Enable them under Authentication → Sign In / Providers.'
            : `Could not sign in: ${error?.message ?? 'unknown error'}`,
        );
      }
      user = data.user;
    }
    const s = new OnlineSession(sb, user.id);
    await s.syncClock();
    return s;
  }

  setOnExit(fn: () => void): void { this.onExit = fn; }

  /* ---------- GameClient ---------- */
  getView(): PrivateView | null { return this.view; }
  getRoom(): RoomSnapshot { return this.snap; }
  isHost(): boolean { return this.snap.hostId === this.myId; }
  subscribe(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  now(): number { return Date.now() + this.offset; }

  submit(stageId: string, payload: unknown) { return this.act({ action: 'submit', stageId, payload, key: `${this.view?.round ?? 0}:${stageId}` }); }
  useAbility(ability: AbilityId, target: PlayerId | null) { return this.act({ action: 'ability', ability, target }); }
  suggest(to: PlayerId, payload: unknown) { return this.act({ action: 'suggest', to, payload }); }
  nominate(target: PlayerId) { return this.act({ action: 'nominate', target }); }
  proposeAlliance(members: PlayerId[], kind: AllianceKind, target?: PlayerId) { return this.act({ action: 'propose_alliance', members, kind, target }); }
  respondAlliance(allianceId: string, accept: boolean) { return this.act({ action: 'respond_alliance', allianceId, accept }); }
  rematch() { return this.act({ action: 'rematch' }); }
  exit(): void {
    void this.leave().finally(() => {
      this.dispose();
      this.onExit?.();
    });
  }

  /* ---------- lobby actions ---------- */
  async createRoom(name: string, avatar: string): Promise<ActionResult> {
    const r = await this.call({ action: 'create_room', name, avatar });
    if (!r.ok) return { ok: false, error: r.error };
    await this.enter(r.data.roomId);
    return { ok: true };
  }
  async joinRoom(code: string, name: string, avatar: string): Promise<ActionResult> {
    const r = await this.call({ action: 'join_room', code, name, avatar });
    if (!r.ok) return { ok: false, error: r.error };
    await this.enter(r.data.roomId);
    return { ok: true };
  }
  async startMatch(): Promise<ActionResult> {
    return this.act({ action: 'start_match' });
  }
  async leave(): Promise<void> {
    if (this.snap.roomId) await this.call({ action: 'leave_room', roomId: this.snap.roomId }).catch(() => undefined);
  }

  /* ---------- internals ---------- */
  private emit(): void { for (const l of [...this.listeners]) l(); }
  private setSnap(patch: Partial<RoomSnapshot>): void { this.snap = { ...this.snap, ...patch }; this.emit(); }

  private async syncClock(): Promise<void> {
    const t0 = Date.now();
    const r = await this.call({ action: 'ping' }).catch(() => null);
    if (r?.now) this.offset = r.now - (t0 + Date.now()) / 2;
  }

  private async call(body: Record<string, unknown>): Promise<ServerResponse> {
    const t0 = Date.now();
    let res: ServerResponse | null = null;
    try {
      const { data: sess } = await this.sb.auth.getSession();
      const r = await fetch('/api/game', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sess.session?.access_token ?? ''}` },
        body: JSON.stringify(body),
      });
      res = (await r.json()) as ServerResponse;
    } catch { /* network or non-JSON response */ }
    if (!res) return { ok: false, error: 'Could not reach the game server.', code: 'NETWORK' };
    if (typeof res.now === 'number') this.offset = res.now - (t0 + Date.now()) / 2;
    return res;
  }

  private async act(body: Record<string, unknown>): Promise<ActionResult> {
    if (!this.snap.roomId) return { ok: false, error: 'Not in a room.' };
    const r = await this.call({ ...body, roomId: this.snap.roomId });
    if (r.ok && (body.action === 'start_match' || body.action === 'rematch')) await this.refresh();
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }

  private async enter(roomId: string): Promise<void> {
    this.setSnap({ roomId });
    await this.refresh();
    this.channel = this.sb
      .channel(`room:${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, () => void this.refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_players', filter: `room_id=eq.${roomId}` }, () => void this.refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_views', filter: `user_id=eq.${this.myId}` }, () => void this.refreshView())
      .subscribe((status) => this.setSnap({ connected: status === 'SUBSCRIBED' }));
    // Fallback polling keeps the game moving even if the realtime socket drops.
    this.timers.push(setInterval(() => void this.refresh(), 5000));
    this.timers.push(setInterval(() => void this.tick(), 1000));
  }

  private async refresh(): Promise<void> {
    if (this.disposed || !this.snap.roomId) return;
    const [room, players] = await Promise.all([
      this.sb.from('rooms').select('id, code, host_id, status, match_id').eq('id', this.snap.roomId).maybeSingle(),
      this.sb.from('room_players').select('user_id, name, avatar, joined_at').eq('room_id', this.snap.roomId),
    ]);
    if (room.error || players.error) return;
    if (!room.data) {
      this.setSnap({ fatal: 'This room no longer exists.' });
      return;
    }
    const lobby = (players.data ?? []).map((p) => ({ userId: p.user_id as string, name: p.name as string, avatar: p.avatar as string, joinedAt: new Date(p.joined_at as string).getTime() })).sort((a, b) => a.joinedAt - b.joinedAt);
    const matchChanged = room.data.match_id !== this.snap.matchId;
    this.snap = { ...this.snap, code: room.data.code, hostId: room.data.host_id, status: room.data.status, matchId: room.data.match_id, players: lobby };
    if (matchChanged) this.view = null;
    this.emit();
    if (room.data.match_id) await this.refreshView();
  }

  private async refreshView(): Promise<void> {
    if (this.disposed || !this.snap.matchId) return;
    const { data } = await this.sb.from('player_views').select('view, version, match_id').eq('match_id', this.snap.matchId).eq('user_id', this.myId).maybeSingle();
    if (!data || data.match_id !== this.snap.matchId) return;
    const v = data.view as PrivateView;
    if (!this.view || v.version >= this.view.version) {
      this.view = v;
      this.emit();
    }
  }

  /** Heartbeat + clock: any client whose view says a deadline has passed asks the server to advance. */
  private async tick(): Promise<void> {
    if (this.disposed || !this.snap.roomId || this.snap.status !== 'playing') return;
    const now = this.now();
    if (now - this.lastBeat > 10_000) {
      this.lastBeat = now;
      void this.call({ action: 'heartbeat', roomId: this.snap.roomId });
    }
    const deadline = this.view?.phaseDeadline ?? null;
    if (deadline !== null && now >= deadline + this.advanceJitter && now - this.lastAdvance > 1500) {
      this.lastAdvance = now;
      await this.call({ action: 'advance', roomId: this.snap.roomId });
      await this.refreshView();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.timers.forEach(clearInterval);
    this.timers = [];
    if (this.channel) void this.sb.removeChannel(this.channel);
    this.channel = null;
    this.listeners.clear();
  }
}
