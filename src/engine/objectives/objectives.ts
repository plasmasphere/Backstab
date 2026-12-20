import type { GameConfig, ObjectiveDefinition, ObjectiveEvalInput, ObjectiveEvalResult, ObjectiveId, PlayerRoundRecord, RoundPlan } from '../../types';
import { OBJECTIVE_IDS } from '../../types';
import type { Rng } from '../randomization/rng';
import { getChallenge } from '../challenges/registry';

/**
 * Objective definitions. Each has a measurable completion condition evaluated
 * from per-round records (never from client data), so adding a new objective
 * means adding one entry here.
 */

const sum = (records: PlayerRoundRecord[], pick: (r: PlayerRoundRecord) => number): number => records.reduce((a, r) => a + pick(r), 0);

/** Goal reached = completed; otherwise failed only at the end. */
function reach(count: number, target: number, isFinal: boolean): ObjectiveEvalResult {
  if (count >= target) return { status: 'completed', progress: Math.min(count, target), target };
  return { status: isFinal ? 'failed' : 'in_progress', progress: count, target };
}

/** "Never do X" goals: failed as soon as X happens, completed only at the end. */
function avoid(violations: number, isFinal: boolean, hadChance: boolean): ObjectiveEvalResult {
  if (violations > 0) return { status: 'failed', progress: 0, target: 1 };
  if (isFinal && hadChance) return { status: 'completed', progress: 1, target: 1 };
  return { status: 'in_progress', progress: 0, target: 1 };
}

const categoriesOf = (schedule: RoundPlan[]) => schedule.map((p) => getChallenge(p.challengeId).category);

export const OBJECTIVES: Record<ObjectiveId, ObjectiveDefinition> = {
  OPPORTUNIST: {
    id: 'OPPORTUNIST',
    name: 'The Opportunist',
    description: 'Finish a round holding strictly more coins than everyone else.',
    difficulty: 2,
    tag: 'greed',
    minPlayers: 2,
    isFeasible: () => true,
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => (r.hasMostCoins ? 1 : 0)), 1, isFinal),
  },
  TRAITOR: {
    id: 'TRAITOR',
    name: 'The Traitor',
    description: 'Successfully betray an alliance: turn on an ally and finish the round with more points than them.',
    difficulty: 3,
    tag: 'social',
    minPlayers: 2,
    isFeasible: () => true,
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.successfulAllianceBetrayals), 1, isFinal),
  },
  SURVIVOR: {
    id: 'SURVIVOR',
    name: 'The Survivor',
    description: 'Never finish a round in last place on your own.',
    difficulty: 2,
    tag: 'stealth',
    minPlayers: 3,
    isFeasible: (_s, n) => n >= 3,
    evaluate: ({ records, isFinal }) => avoid(sum(records, (r) => (r.isLast ? 1 : 0)), isFinal, records.length > 0),
  },
  GHOST: {
    id: 'GHOST',
    name: 'The Ghost',
    description: 'Never be the player the table votes against.',
    difficulty: 2,
    tag: 'stealth',
    minPlayers: 3,
    isFeasible: (s) => categoriesOf(s).includes('VOTING'),
    evaluate: ({ records, isFinal }) => avoid(sum(records, (r) => (r.votedOut ? 1 : 0)), isFinal, true),
  },
  COLLECTOR: {
    id: 'COLLECTOR',
    name: 'The Collector',
    description: 'Win challenges to collect trophies. Gather three.',
    difficulty: 3,
    tag: 'greed',
    minPlayers: 2,
    isFeasible: () => true,
    evaluate: ({ records, isFinal, config }) => reach(sum(records, (r) => (r.wonChallenge ? 1 : 0)), config.collectorTarget, isFinal),
  },
  MANIPULATOR: {
    id: 'MANIPULATOR',
    name: 'The Manipulator',
    description: 'Convince two different players to make exactly the decision you suggested.',
    difficulty: 3,
    tag: 'social',
    minPlayers: 3,
    isFeasible: (s, n) => n >= 3 && s.some((p) => getChallenge(p.challengeId).suggestable),
    evaluate({ records, isFinal }) {
      const distinct = new Set(records.flatMap((r) => r.manipulatedPlayers));
      return reach(distinct.size, 2, isFinal);
    },
  },
  GAMBLER: {
    id: 'GAMBLER',
    name: 'The Gambler',
    description: 'Win a high-risk gamble.',
    difficulty: 1,
    tag: 'risk',
    minPlayers: 2,
    isFeasible: (s) => s.some((p) => getChallenge(p.challengeId).category === 'RISK' && p.challengeId !== 'the-lottery'),
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.highRiskWins), 1, isFinal),
  },
  ORACLE: {
    id: 'ORACLE',
    name: 'The Oracle',
    description: 'Make three correct predictions.',
    difficulty: 2,
    tag: 'stealth',
    minPlayers: 2,
    isFeasible: (s) => categoriesOf(s).includes('PREDICTION'),
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.correctPredictions), 3, isFinal),
  },
  LIAR: {
    id: 'LIAR',
    name: 'The Liar',
    description: 'Fool three players with your bluffs.',
    difficulty: 2,
    tag: 'social',
    minPlayers: 3,
    isFeasible: (s, n) => n >= 3 && categoriesOf(s).includes('BLUFF'),
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.fooled), 3, isFinal),
  },
  SABOTEUR: {
    id: 'SABOTEUR',
    name: 'The Saboteur',
    description: 'Land two sabotage abilities (BOMB or SWAP) that are not blocked.',
    difficulty: 2,
    tag: 'combat',
    minPlayers: 2,
    isFeasible: (s) => s.filter((p) => !p.modifiers.includes('NO_ABILITIES')).length >= 2,
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.sabotagesLanded), 2, isFinal),
  },
};

export const getObjective = (id: ObjectiveId): ObjectiveDefinition => OBJECTIVES[id];

export function evaluateObjective(id: ObjectiveId, records: PlayerRoundRecord[], isFinal: boolean, playerCount: number, config: GameConfig): ObjectiveEvalResult {
  const input: ObjectiveEvalInput = { records, isFinal, playerCount, config };
  return OBJECTIVES[id].evaluate(input);
}

export const objectiveReward = (id: ObjectiveId, config: GameConfig): number => config.objectiveRewards[OBJECTIVES[id].difficulty];

/**
 * Randomised but balanced assignment: objectives are stratified by difficulty
 * and interleaved, so no table is all-hard or all-easy, and duplicates only
 * occur once the pool is exhausted.
 */
export function assignObjectives(rng: Rng, playerIds: string[], schedule: RoundPlan[]): Record<string, ObjectiveId> {
  const feasible = OBJECTIVE_IDS.map((id) => OBJECTIVES[id]).filter((o) => playerIds.length >= o.minPlayers && o.isFeasible(schedule, playerIds.length));
  const byDiff: Record<number, ObjectiveDefinition[]> = { 1: [], 2: [], 3: [] };
  for (const o of feasible) (byDiff[o.difficulty] as ObjectiveDefinition[]).push(o);
  const buckets = [rng.shuffle(byDiff[2] ?? []), rng.shuffle(byDiff[1] ?? []), rng.shuffle(byDiff[3] ?? [])];

  // Interleave medium, easy, hard, medium, easy, hard...
  const deck: ObjectiveDefinition[] = [];
  while (buckets.some((b) => b.length)) for (const b of buckets) if (b.length) deck.push(b.shift() as ObjectiveDefinition);
  if (deck.length === 0) throw new Error('No feasible objectives');

  const order = rng.shuffle(playerIds);
  const out: Record<string, ObjectiveId> = {};
  order.forEach((p, i) => {
    out[p] = (deck[i % deck.length] as ObjectiveDefinition).id;
  });
  return out;
}
