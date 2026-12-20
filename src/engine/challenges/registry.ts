import type { ChallengeCategory, ChallengeDefinition, GameConfig, ModifierId, RoundPlan } from '../../types';
import { CHALLENGE_CATEGORIES } from '../../types';
import type { Rng } from '../randomization/rng';
import { BLUFF_CHALLENGES } from './bluff';
import { NEGOTIATION_CHALLENGES } from './negotiation';
import { PREDICTION_CHALLENGES } from './prediction';
import { RISK_CHALLENGES } from './risk';
import { STRATEGY_CHALLENGES } from './strategy';
import { VOTING_CHALLENGES } from './voting';

export const ALL_CHALLENGES: readonly ChallengeDefinition[] = [
  ...BLUFF_CHALLENGES,
  ...PREDICTION_CHALLENGES,
  ...NEGOTIATION_CHALLENGES,
  ...RISK_CHALLENGES,
  ...VOTING_CHALLENGES,
  ...STRATEGY_CHALLENGES,
];

const BY_ID = new Map(ALL_CHALLENGES.map((c) => [c.id, c]));

export function getChallenge(id: string): ChallengeDefinition {
  const c = BY_ID.get(id);
  if (!c) throw new Error(`Unknown challenge: ${id}`);
  return c;
}

/** Challenges whose rules are valid for this player count. */
export function eligibleChallenges(playerCount: number): ChallengeDefinition[] {
  return ALL_CHALLENGES.filter((c) => playerCount >= c.minPlayers && playerCount <= c.maxPlayers);
}

/**
 * Balanced challenge sequence:
 *  - only challenges valid for the player count
 *  - no duplicate challenge in a match
 *  - distinct categories first (a different flavour every round), repeating
 *    categories only when too few categories are eligible
 *  - weights come from the challenge definition, overridable via config
 */
export function selectChallenges(rng: Rng, playerCount: number, rounds: number, config: GameConfig): string[] {
  const eligible = eligibleChallenges(playerCount);
  if (eligible.length < rounds) {
    throw new Error(`Only ${eligible.length} challenges available for ${playerCount} players; need ${rounds}`);
  }
  const weight = (c: ChallengeDefinition) => (config.challengeWeights[c.id] ?? 1) * c.weight;
  const categories: ChallengeCategory[] = rng.shuffle(CHALLENGE_CATEGORIES.filter((cat) => eligible.some((c) => c.category === cat)));

  const chosen: ChallengeDefinition[] = [];
  for (let i = 0; i < rounds; i++) {
    const cat = categories[i % categories.length] as ChallengeCategory;
    let pool = eligible.filter((c) => c.category === cat && !chosen.includes(c));
    if (pool.length === 0) pool = eligible.filter((c) => !chosen.includes(c));
    chosen.push(rng.weighted(pool, weight));
  }
  return chosen.map((c) => c.id);
}

/**
 * Round modifiers: at most one per round. NO_ABILITIES is used at most once
 * per match and never in round 1; the final round can be HIGH_STAKES.
 */
export function selectModifiers(rng: Rng, rounds: number, config: GameConfig): ModifierId[][] {
  const out: ModifierId[][] = [];
  let noAbilitiesUsed = false;
  for (let r = 1; r <= rounds; r++) {
    const mods: ModifierId[] = [];
    if (r === rounds && rounds > 1 && rng.chance(0.5)) {
      mods.push('HIGH_STAKES');
    } else if (r > 1 && rng.chance(config.modifierProbability)) {
      const options: ModifierId[] = ['SPEED_ROUND', 'HIGH_STAKES'];
      if (!noAbilitiesUsed) options.push('NO_ABILITIES');
      const m = rng.pick(options);
      if (m === 'NO_ABILITIES') noAbilitiesUsed = true;
      mods.push(m);
    }
    out.push(mods);
  }
  return out;
}

export function buildSchedule(rng: Rng, challengeIds: string[], modifiers: ModifierId[][]): RoundPlan[] {
  void rng;
  return challengeIds.map((challengeId, i) => ({ round: i + 1, challengeId, modifiers: modifiers[i] ?? [], eventId: null }));
}
