import type { ChallengeCtx, MatchState, PlayerId } from '../../src/types';
import { Rng } from '../../src/engine/randomization/rng';
import { ABILITY_IDS } from '../../src/types';
import {
  createMatch,
  getChallengeContext,
  currentDef,
  currentStage,
  stageActors,
  submitAction,
  suggestDecision,
  tick,
  useAbilityAction,
} from '../../src/engine';

export const T0 = 1_000_000;

export const mkPlayers = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, avatar: `a${i % 8}` }));

export function newMatch(n: number, seed = 'seed-1', config = {}): MatchState {
  const r = createMatch({ matchId: `m-${seed}`, seed, players: mkPlayers(n), now: T0, config });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

/** Advance to the first moment a challenge is active. */
export function toChallenge(state: MatchState, now = T0): { state: MatchState; now: number } {
  let s = state;
  let t = now;
  for (let i = 0; i < 10 && s.phase !== 'CHALLENGE'; i++) {
    t = Math.max(t, s.phaseDeadline ?? t);
    const r = tick(s, t);
    if (!r.ok) throw new Error(r.error.message);
    s = r.state;
  }
  return { state: s, now: t };
}

/** Build a bare ChallengeCtx for direct resolve() tests. */
export function mkCtx(partial: Partial<ChallengeCtx> & { players: PlayerId[] }): ChallengeCtx {
  return {
    round: 1,
    stageId: 'main',
    scores: Object.fromEntries(partial.players.map((p) => [p, 0])),
    coins: Object.fromEntries(partial.players.map((p) => [p, 4])),
    setup: { public: {}, hidden: {}, secret: {} },
    subs: {},
    rng: (label: string) => new Rng(`test|${label}`),
    config: newMatch(2).config,
    ...partial,
  };
}

export interface SimOptions {
  seed: string;
  n: number;
  botSeed?: string;
  abilityRate?: number;
  suggestRate?: number;
  /** Players who never act (simulates AFK). */
  afk?: PlayerId[];
}

/** Drive a full match with simulated players, using only the public engine API. */
export function runMatch(opts: SimOptions): { state: MatchState; steps: number } {
  const bot = new Rng(opts.botSeed ?? `${opts.seed}-bot`);
  let s = newMatch(opts.n, opts.seed, { stageDurationScale: 0.1 });
  let now = T0;
  let steps = 0;
  while (s.phase !== 'RESULTS' && steps++ < 2000) {
    if (s.phase === 'CHALLENGE') {
      const def = currentDef(s);
      const stage = currentStage(s);
      const actors = bot.shuffle(stageActors(s)).filter((p) => !(opts.afk ?? []).includes(p));
      for (const pid of actors) {
        if (s.phase !== 'CHALLENGE' || currentStage(s).id !== stage.id) break;
        if (s.runtime?.subs[stage.id]?.[pid] !== undefined) continue;
        const ctx = getChallengeContext(s);
        if (bot.chance(opts.abilityRate ?? 0.3)) {
          const ability = bot.pick(ABILITY_IDS);
          const target = ability === 'SHIELD' ? null : bot.pick(s.runtime!.participants.filter((p) => p !== pid));
          const r = useAbilityAction(s, pid, ability, target, now);
          if (r.ok) s = r.state;
        }
        if (def.suggestable && stage.id === 'main' && bot.chance(opts.suggestRate ?? 0.2)) {
          const to = bot.pick(s.runtime!.participants.filter((p) => p !== pid));
          const r = suggestDecision(s, pid, to, def.botPayload(getChallengeContext(s), stage.id, to, bot), now);
          if (r.ok) s = r.state;
        }
        const payload = def.botPayload(ctx, stage.id, pid, bot);
        const res = submitAction(s, { playerId: pid, stageId: stage.id, payload }, now);
        if (!res.ok) throw new Error(`bot submit rejected in ${def.id}/${stage.id}: ${res.error.message}`);
        s = res.state;
      }
    }
    if (s.phase === 'RESULTS') break;
    now = Math.max(now, s.phaseDeadline ?? now);
    const r = tick(s, now);
    if (!r.ok) throw new Error(r.error.message);
    s = r.state;
  }
  return { state: s, steps };
}
