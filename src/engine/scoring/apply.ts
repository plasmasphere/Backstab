import type { DeltaSource, MatchState, RawDelta, ScoreDelta } from '../../types';

/**
 * The only function that mutates scores or coins. Clamps so coins (and,
 * optionally, score) never go below zero, and records every applied change
 * in the score history for breakdowns and the final timeline.
 */
export function applyDeltas(s: MatchState, raws: RawDelta[], source: DeltaSource, round: number): ScoreDelta[] {
  const applied: ScoreDelta[] = [];
  for (const raw of raws) {
    const p = s.players[raw.playerId];
    if (!p) continue;
    let points = Math.trunc(raw.points);
    let coins = Math.trunc(raw.coins);
    if (!s.config.allowNegativeScore && p.score + points < 0) points = -p.score;
    if (p.coins + coins < 0) coins = -p.coins;
    if (points === 0 && coins === 0) continue;
    p.score += points;
    p.coins += coins;
    const delta: ScoreDelta = { playerId: raw.playerId, points, coins, reason: raw.reason, source, round, scoreAfter: p.score, coinsAfter: p.coins };
    s.scoreHistory.push(delta);
    applied.push(delta);
  }
  return applied;
}
