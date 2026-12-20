import type { AbilityId, AllianceKind, PlayerId } from '../types';
import type { PrivateView } from '../engine';

/**
 * The ONLY surface the UI talks to. The practice-mode implementation runs the
 * engine in the browser against simulated players; the Phase 3 implementation
 * will talk to Supabase (Edge Functions + Realtime). The UI never sees raw
 * MatchState, only PrivateView.
 */
export interface ActionResult {
  ok: boolean;
  error?: string;
}

export type ClientMode = 'practice' | 'online';

export interface GameClient {
  readonly mode: ClientMode;
  readonly myId: PlayerId;
  /** Latest view for this player (null before a match exists). */
  getView(): PrivateView | null;
  subscribe(listener: () => void): () => void;
  /** Server clock in ms (locally: Date.now()). */
  now(): number;
  submit(stageId: string, payload: unknown): Promise<ActionResult>;
  useAbility(ability: AbilityId, target: PlayerId | null): Promise<ActionResult>;
  suggest(to: PlayerId, payload: unknown): Promise<ActionResult>;
  nominate(target: PlayerId): Promise<ActionResult>;
  proposeAlliance(members: PlayerId[], kind: AllianceKind, target?: PlayerId): Promise<ActionResult>;
  respondAlliance(allianceId: string, accept: boolean): Promise<ActionResult>;
  rematch(): Promise<ActionResult>;
  exit(): void;
  dispose(): void;
}
