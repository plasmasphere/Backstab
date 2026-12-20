import type { GameConfig } from '../../types';

/**
 * All balance knobs live here (or arrive as overrides in createMatch), so
 * individual weights can be tuned without touching challenge code.
 */
export const DEFAULT_CONFIG: GameConfig = {
  totalRounds: 4,
  minPlayers: 2,
  maxPlayers: 10,

  startingCoinsOptions: [3, 4, 5],
  /** Final ranking points = score + floor(coins * rate). */
  coinToPointRate: 0.5,
  allowNegativeScore: false,

  phaseDurationsMs: {
    objectives: 10_000,
    roundIntro: 6_000,
    reveal: 12_000,
    scoreUpdate: 5_000,
  },
  stageDurationScale: 1,

  /** Multiplies all points a challenge of this category awards or removes. */
  categoryMultiplier: {
    BLUFF: 1,
    PREDICTION: 1,
    NEGOTIATION: 1,
    RISK: 1,
    VOTING: 1,
    STRATEGY: 1,
  },
  /** Per-challenge override multiplier by challenge id. */
  challengeWeights: {},

  /** Objective reward points by difficulty (1 easy, 2 medium, 3 hard). */
  objectiveRewards: { 1: 4, 2: 6, 3: 8 },
  collectorTarget: 3,

  eventProbability: 0.6,
  maxEventsPerMatch: 2,
  modifierProbability: 0.3,

  reconnectGraceMs: 60_000,
  maxSuggestionsPerRound: 2,
  maxActiveAlliancesPerPlayer: 2,
  allianceLifetimeRounds: 2,
  swapMaxTransfer: 3,
};

export function mergeConfig(overrides?: Partial<GameConfig>): GameConfig {
  if (!overrides) return structuredClone(DEFAULT_CONFIG);
  return {
    ...structuredClone(DEFAULT_CONFIG),
    ...overrides,
    phaseDurationsMs: { ...DEFAULT_CONFIG.phaseDurationsMs, ...(overrides.phaseDurationsMs ?? {}) },
    categoryMultiplier: { ...DEFAULT_CONFIG.categoryMultiplier, ...(overrides.categoryMultiplier ?? {}) },
    challengeWeights: { ...DEFAULT_CONFIG.challengeWeights, ...(overrides.challengeWeights ?? {}) },
    objectiveRewards: { ...DEFAULT_CONFIG.objectiveRewards, ...(overrides.objectiveRewards ?? {}) },
  };
}
