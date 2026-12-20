import type { AbilityId, AllianceKind, GameConfig, MatchState, Outcome, PlayerId } from '../../types';
import {
  createMatch, tick, submitAction, useAbilityAction, suggestDecision, nominate, proposeAlliance, respondAlliance,
  closeMatch, getPrivateView, currentDef, currentStage, stageActors, getChallengeContext, Rng, generateSeed, rngFor, ABILITY_INFO,
} from '../../engine';
import type { PrivateView } from '../../engine';
import type { ActionResult, GameClient } from '../client';

/**
 * PRACTICE MODE. The real, unmodified engine runs in the browser against
 * simulated players. This is NOT online multiplayer: it exists so a person
 * can learn the game solo, and so the UI can be built and tested end to end.
 * Everything here is clearly separated from the (Phase 3) online client.
 */

const BOT_NAMES = ['Mira', 'Dex', 'Juno', 'Kai', 'Nova', 'Rook', 'Sable', 'Tess', 'Vex'];
const BOT_AVATARS = ['🦊', '🐺', '🦉', '🐙', '🦈', '🐍', '🦂', '🐗', '🦅'];
export const HUMAN_AVATARS = ['🦁', '🐯', '🐻', '🐼', '🦝', '🐸', '🐵', '🦄', '🐲', '🦖'];

export interface PracticeOptions {
  humanName: string;
  humanAvatar: string;
  botCount: number; // 1..9
  seed?: string;
  config?: Partial<GameConfig>;
  /** Injectable for tests. */
  clock?: () => number;
  /** Set false in tests to drive the loop manually with step(). */
  autoStart?: boolean;
}

interface BotPlan { at: number }

export class LocalGame implements GameClient {
  readonly mode = 'practice' as const;
  readonly myId = 'you';
  private state: MatchState;
  private listeners = new Set<() => void>();
  private cachedView: PrivateView | null = null;
  private cachedVersion = -1;
  private timer: ReturnType<typeof setInterval> | null = null;
  private plans = new Map<string, BotPlan>();
  private botIds: PlayerId[];
  private clock: () => number;
  private exited = false;
  private onExit: (() => void) | null = null;
  private readonly seed: string;
  private readonly opts: PracticeOptions;
  private rng: Rng;

  constructor(opts: PracticeOptions) {
    this.opts = opts;
    this.clock = opts.clock ?? (() => Date.now());
    this.seed = opts.seed ?? generateSeed();
    this.rng = new Rng(`${this.seed}:sim`);
    const bots = Math.max(1, Math.min(9, opts.botCount));
    this.botIds = Array.from({ length: bots }, (_, i) => `bot-${i + 1}`);
    this.state = this.create(this.seed);
    if (opts.autoStart !== false) this.start();
  }

  private create(seed: string): MatchState {
    const names = new Rng(`${seed}:names`).shuffle(BOT_NAMES.map((n, i) => ({ n, a: BOT_AVATARS[i] as string })));
    const players = [
      { id: this.myId, name: this.opts.humanName || 'You', avatar: this.opts.humanAvatar },
      ...this.botIds.map((id, i) => ({ id, name: (names[i] as { n: string }).n, avatar: (names[i] as { a: string }).a })),
    ];
    const out = createMatch({ matchId: `practice-${seed}`, seed, players, config: this.opts.config, now: this.clock() });
    if (!out.ok) throw new Error(out.error.message);
    return out.state;
  }

  /* ---------------- GameClient ---------------- */

  getView(): PrivateView | null {
    if (this.cachedVersion !== this.state.version) {
      this.cachedView = getPrivateView(this.state, this.myId);
      this.cachedVersion = this.state.version;
    }
    return this.cachedView;
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  now(): number {
    return this.clock();
  }

  setOnExit(fn: () => void): void {
    this.onExit = fn;
  }

  submit(stageId: string, payload: unknown): Promise<ActionResult> {
    return Promise.resolve(this.apply(submitAction(this.state, { playerId: this.myId, stageId, payload, key: `${this.state.round}:${stageId}` }, this.clock())));
  }
  useAbility(ability: AbilityId, target: PlayerId | null): Promise<ActionResult> {
    return Promise.resolve(this.apply(useAbilityAction(this.state, this.myId, ability, target, this.clock())));
  }
  suggest(to: PlayerId, payload: unknown): Promise<ActionResult> {
    return Promise.resolve(this.apply(suggestDecision(this.state, this.myId, to, payload, this.clock())));
  }
  nominate(target: PlayerId): Promise<ActionResult> {
    return Promise.resolve(this.apply(nominate(this.state, this.myId, target, this.clock())));
  }
  proposeAlliance(members: PlayerId[], kind: AllianceKind, target?: PlayerId): Promise<ActionResult> {
    return Promise.resolve(this.apply(proposeAlliance(this.state, this.myId, members, kind, target, this.clock())));
  }
  respondAlliance(id: string, accept: boolean): Promise<ActionResult> {
    return Promise.resolve(this.apply(respondAlliance(this.state, this.myId, id, accept, this.clock())));
  }
  rematch(): Promise<ActionResult> {
    const r = closeMatch(this.state, 'REMATCH', this.clock());
    if (!r.ok) return Promise.resolve({ ok: false, error: r.error.message });
    // Fresh seed, same table.
    this.plans.clear();
    this.state = this.create(generateSeed());
    this.emit();
    return Promise.resolve({ ok: true });
  }
  exit(): void {
    this.exited = true;
    this.dispose();
    this.onExit?.();
  }
  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
  }

  /* ---------------- loop ---------------- */

  start(): void {
    if (this.timer || this.exited) return;
    this.timer = setInterval(() => this.step(), 250);
  }

  /** One simulation step: bots act, then the engine clock advances. Exposed for tests. */
  step(now: number = this.clock()): void {
    if (this.exited) return;
    let changed = false;
    changed = this.botsAct(now) || changed;
    const t = tick(this.state, now);
    if (t.ok && !t.noop) {
      this.state = t.state;
      changed = true;
    }
    if (changed) this.emit();
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }

  private apply(out: Outcome): ActionResult {
    if (!out.ok) return { ok: false, error: out.error.message };
    if (!out.noop) {
      this.state = out.state;
      this.emit();
    }
    return { ok: true };
  }

  private applyBot(out: Outcome): boolean {
    if (out.ok && !out.noop) {
      this.state = out.state;
      return true;
    }
    return false;
  }

  /** Simulated players decide after a human-like delay. */
  private botsAct(now: number): boolean {
    const s = this.state;
    let changed = false;
    if (s.phase !== 'CHALLENGE' || !s.runtime || s.runtime.resolved) return false;
    const rt = s.runtime;
    const def = currentDef(s);
    const stage = currentStage(s);
    const stageMs = stage.durationSec * 1000 * s.config.stageDurationScale;
    const actors = stageActors(this.state);

    for (const bot of this.botIds) {
      const key = `${rt.round}:${stage.id}:${bot}`;
      if (!actors.includes(bot) || this.state.runtime?.subs[stage.id]?.[bot] !== undefined) continue;
      let plan = this.plans.get(key);
      if (!plan) {
        const lo = Math.min(1200, stageMs * 0.15);
        const hi = Math.max(lo + 200, Math.min(7000, stageMs * 0.55));
        plan = { at: now + this.rng.int(Math.round(lo), Math.round(hi)) };
        this.plans.set(key, plan);
      }
      if (now < plan.at) continue;
      const cur = this.state;
      if (cur.phase !== 'CHALLENGE' || currentStage(cur).id !== stage.id) break;

      // Occasional ability use and chaos nominations.
      const brng = rngFor(cur.seed, 'bot', bot, String(rt.round), stage.id);
      if (!cur.runtime?.usedAbility[bot] && !cur.runtime?.modifiers.includes('NO_ABILITIES') && brng.chance(0.15)) {
        const options = def.allowedAbilities.filter((a) => (cur.players[bot]?.charges[a] ?? 0) > 0);
        if (options.length) {
          const ability = brng.pick(options);
          const others = (cur.runtime?.participants ?? []).filter((p) => p !== bot);
          const target = ability === 'SHIELD' ? null : brng.pick(others);
          changed = this.applyBot(useAbilityAction(this.state, bot, ability, target, now)) || changed;
        }
      }
      if (cur.runtime?.flags.chaosVote && cur.runtime.chaosNominations[bot] === undefined) {
        const others = cur.runtime.participants.filter((p) => p !== bot);
        changed = this.applyBot(nominate(this.state, bot, brng.pick(others), now)) || changed;
      }

      const payload = def.botPayload(getChallengeContext(this.state), stage.id, bot, brng);
      const r = submitAction(this.state, { playerId: bot, stageId: stage.id, payload }, now);
      changed = this.applyBot(r) || changed;
      this.plans.delete(key);
    }

    // Bots answer alliance proposals sometimes.
    for (const a of this.state.alliances) {
      if (a.status !== 'pending') continue;
      for (const m of a.members) {
        if (this.botIds.includes(m) && !a.accepted.includes(m)) {
          const accept = rngFor(this.state.seed, 'ally', a.id, m).chance(0.55);
          changed = this.applyBot(respondAlliance(this.state, m, a.id, accept, now)) || changed;
        }
      }
    }
    return changed;
  }
}

export { ABILITY_INFO };
