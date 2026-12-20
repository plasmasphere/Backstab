import type { ChallengeCtx, ChallengeDefinition, MatchState, PlayerId, RoundRuntime, StageDef } from '../types';
import { rngFor } from './randomization/rng';
import { getChallenge } from './challenges/registry';

/** Build the read-only context handed to challenge code. */
export function makeCtx(s: MatchState, stageId?: string): ChallengeCtx {
  const rt = s.runtime as RoundRuntime;
  const def = getChallenge(rt.challengeId);
  const scores: Record<PlayerId, number> = {};
  const coins: Record<PlayerId, number> = {};
  for (const id of s.playerOrder) {
    scores[id] = (s.players[id] as { score: number }).score;
    coins[id] = (s.players[id] as { coins: number }).coins;
  }
  return {
    round: rt.round,
    stageId: stageId ?? (def.stages[rt.stageIndex] as StageDef).id,
    players: rt.participants,
    scores,
    coins,
    setup: rt.setup,
    subs: rt.subs,
    rng: (label: string) => rngFor(s.seed, `r${rt.round}`, rt.challengeId, label),
    config: s.config,
  };
}

export function currentDef(s: MatchState): ChallengeDefinition {
  return getChallenge((s.runtime as RoundRuntime).challengeId);
}

export function currentStage(s: MatchState): StageDef {
  const rt = s.runtime as RoundRuntime;
  return currentDef(s).stages[rt.stageIndex] as StageDef;
}

/** Players who must act in the current stage. */
export function stageActors(s: MatchState): PlayerId[] {
  const stage = currentStage(s);
  return stage.actors ? stage.actors(makeCtx(s, stage.id)) : (s.runtime as RoundRuntime).participants;
}

/**
 * Challenge context for simulated players / tests: the exact context the
 * server uses to validate and resolve the current stage.
 */
export function getChallengeContext(s: MatchState): ChallengeCtx {
  return makeCtx(s);
}
