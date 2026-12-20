import type { ChallengeCategory, ChallengeDefinition, GameConfig, MatchState, ModifierId, PlayerId, PlayerRoundRecord, PlayerState, RawDelta, RewardProfile, RoundFlags } from '../../types';
import { hashString } from '../randomization/rng';

/**
 * Score framework. All numbers are server-computed. Challenge weights,
 * category multipliers, reward profiles and modifiers are applied here, so
 * balance changes never touch challenge code.
 */

/** Final-ranking value of a player: score plus converted coins. */
export const effectiveScore = (p: Pick<PlayerState, 'score' | 'coins'>, config: GameConfig): number =>
  p.score + Math.floor(p.coins * config.coinToPointRate);

const wins = (records: PlayerRoundRecord[] | undefined): number => (records ?? []).filter((r) => r.wonChallenge).length;

/**
 * Consistent tie-breaking, in order:
 *  1. effective score (score + coins bonus)
 *  2. objective completed
 *  3. coins
 *  4. challenge wins
 *  5. deterministic hash of (seed, playerId) so ties never depend on call order
 */
export function rankPlayers(state: Pick<MatchState, 'players' | 'playerOrder' | 'playerRounds' | 'config' | 'seed'>): PlayerId[] {
  const cfg = state.config;
  return [...state.playerOrder].sort((a, b) => {
    const pa = state.players[a] as PlayerState;
    const pb = state.players[b] as PlayerState;
    return (
      effectiveScore(pb, cfg) - effectiveScore(pa, cfg) ||
      Number(pb.objectiveStatus === 'completed' && pb.objectiveRewardPaid) - Number(pa.objectiveStatus === 'completed' && pa.objectiveRewardPaid) ||
      pb.coins - pa.coins ||
      wins(state.playerRounds[b]) - wins(state.playerRounds[a]) ||
      hashString(`${state.seed}|tie|${a}`) - hashString(`${state.seed}|tie|${b}`)
    );
  });
}

const ROLLED_PROFILE: Record<RewardProfile, { cat?: ChallengeCategory; pos: number; neg: number }> = {
  STANDARD: { pos: 1, neg: 1 },
  HIGH_ROLLER: { cat: 'RISK', pos: 1.5, neg: 1.5 },
  SLOW_BURN: { pos: 1, neg: 0.75 },
};

/** Round half away from zero (symmetric for gains and losses) without ever turning a real gain/loss into 0. */
function roundNonZero(original: number, scaled: number): number {
  const r = Math.sign(scaled) * Math.round(Math.abs(scaled));
  if (r === 0 && original !== 0) return Math.sign(original);
  return r || 0;
}

/** Apply category multiplier, per-challenge weight, reward profile, HIGH_STAKES and event multiplier to challenge points. Coins are never scaled. */
export function scaleChallengeDeltas(
  deltas: RawDelta[],
  def: ChallengeDefinition,
  config: GameConfig,
  profile: RewardProfile,
  modifiers: ModifierId[],
  flags: Pick<RoundFlags, 'rewardMultiplier'>,
): RawDelta[] {
  const base = (config.categoryMultiplier[def.category] ?? 1) * (config.challengeWeights[def.id] ?? 1) * (modifiers.includes('HIGH_STAKES') ? 1.5 : 1);
  const prof = ROLLED_PROFILE[profile];
  const profileApplies = !prof.cat || prof.cat === def.category;
  return deltas.map((d) => {
    if (d.points === 0) return { ...d };
    const factor = d.points > 0 ? base * (profileApplies ? prof.pos : 1) * flags.rewardMultiplier : base * (profileApplies ? prof.neg : 1);
    return { ...d, points: roundNonZero(d.points, d.points * factor) };
  });
}
