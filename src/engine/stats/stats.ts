import type { Award, MatchState, PlayerId, PlayerRoundRecord } from '../../types';
import { hashString } from '../randomization/rng';

/** Aggregated, deterministic statistics derived purely from per-round records. */
export interface PlayerSummary {
  betrayals: number;
  timesBetrayed: number;
  manipulations: number;
  pointsLost: number;
  pointsGained: number;
  votesReceived: number;
  riskWins: number;
  riskLosses: number;
  correctPredictions: number;
  challengeWins: number;
  worstRank: number;
}

export function summarizeRecords(records: PlayerRoundRecord[]): PlayerSummary {
  const sum = (f: (r: PlayerRoundRecord) => number) => records.reduce((a, r) => a + f(r), 0);
  return {
    betrayals: sum((r) => r.betrayals),
    timesBetrayed: sum((r) => r.timesBetrayed),
    manipulations: sum((r) => r.manipulatedPlayers.length),
    pointsLost: sum((r) => r.pointsLost),
    pointsGained: sum((r) => r.pointsGained),
    votesReceived: sum((r) => r.votesReceived),
    riskWins: sum((r) => r.riskWins),
    riskLosses: sum((r) => r.riskLosses),
    correctPredictions: sum((r) => r.correctPredictions),
    challengeWins: sum((r) => (r.wonChallenge ? 1 : 0)),
    worstRank: records.length ? Math.max(...records.map((r) => r.rank)) : 1,
  };
}

interface AwardDef {
  id: string;
  name: string;
  description: string;
  /** Minimum stat value required to earn the award at all (no awards for nothing). */
  min: number;
  stat: (s: PlayerSummary, finalRank: number) => number;
}

/**
 * Awards are derived ONLY from recorded match statistics (never random).
 * Ties are broken by a deterministic seeded hash.
 */
export const AWARD_DEFS: AwardDef[] = [
  { id: 'CEO_OF_BETRAYAL', name: 'CEO of Betrayal', description: 'Betrayed the most people.', min: 1, stat: (s) => s.betrayals },
  { id: 'PROFESSIONAL_VICTIM', name: 'Professional Victim', description: 'Was betrayed more than anyone else.', min: 1, stat: (s) => s.timesBetrayed },
  { id: 'HUMAN_COIN_FLIP', name: 'Human Coin Flip', description: 'Took the most gambles and let fate decide.', min: 2, stat: (s) => s.riskWins + s.riskLosses },
  { id: 'MASTER_MANIPULATOR', name: 'Master Manipulator', description: 'Talked the most players into their decisions.', min: 1, stat: (s) => s.manipulations },
  { id: 'WALKING_DISASTER', name: 'Walking Disaster', description: 'Lost the most points over the match.', min: 5, stat: (s) => s.pointsLost },
  { id: 'MOST_WANTED', name: 'Most Wanted', description: 'Collected the most votes against them.', min: 2, stat: (s) => s.votesReceived },
  { id: 'BIGGEST_COMEBACK', name: 'Biggest Comeback', description: 'Climbed furthest from their lowest rank to their final rank.', min: 2, stat: (s, finalRank) => s.worstRank - finalRank },
  { id: 'UNLUCKIEST_PLAYER', name: 'Unluckiest Player', description: 'Lost the most gambles.', min: 2, stat: (s) => s.riskLosses },
];

export function computeAwards(s: Pick<MatchState, 'playerOrder' | 'playerRounds' | 'seed'>, finalRanks: Record<PlayerId, number>): Award[] {
  const summaries: Record<PlayerId, PlayerSummary> = {};
  for (const id of s.playerOrder) summaries[id] = summarizeRecords(s.playerRounds[id] ?? []);

  const awards: Award[] = [];
  for (const def of AWARD_DEFS) {
    const scored = s.playerOrder.map((id) => ({ id, value: def.stat(summaries[id] as PlayerSummary, finalRanks[id] ?? 1) }));
    const best = Math.max(...scored.map((x) => x.value));
    if (best < def.min) continue;
    const tied = scored.filter((x) => x.value === best).sort((a, b) => hashString(`${s.seed}|${def.id}|${a.id}`) - hashString(`${s.seed}|${def.id}|${b.id}`));
    awards.push({ id: def.id, name: def.name, description: def.description, playerId: (tied[0] as { id: string }).id, value: best });
  }
  return awards;
}

/** Rows for the persistent `player_statistics` table: one update per player per match. */
export function buildStatisticsUpdates(s: MatchState): Array<{
  player_id: PlayerId;
  matches_played: number;
  wins: number;
  betrayals: number;
  successful_predictions: number;
  biggest_comeback: number;
}> {
  if (!s.final) return [];
  const rankOf: Record<PlayerId, number> = {};
  s.final.ranking.forEach((r) => (rankOf[r.playerId] = r.rank));
  return s.playerOrder.map((id) => {
    const sum = summarizeRecords(s.playerRounds[id] ?? []);
    return {
      player_id: id,
      matches_played: 1,
      wins: s.final?.winners.includes(id) ? 1 : 0,
      betrayals: sum.betrayals,
      successful_predictions: sum.correctPredictions,
      biggest_comeback: Math.max(0, sum.worstRank - (rankOf[id] ?? 1)),
    };
  });
}
