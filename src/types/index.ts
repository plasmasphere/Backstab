import type { Rng } from '../engine/randomization/rng';

/* =========================================================================
 * Primitive ids & enums
 * ======================================================================= */

export type PlayerId = string;

export const ABILITY_IDS = ['BOMB', 'SHIELD', 'SPY', 'SWAP'] as const;
export type AbilityId = (typeof ABILITY_IDS)[number];

export const CHALLENGE_CATEGORIES = ['BLUFF', 'PREDICTION', 'NEGOTIATION', 'RISK', 'VOTING', 'STRATEGY'] as const;
export type ChallengeCategory = (typeof CHALLENGE_CATEGORIES)[number];

export type ModifierId = 'SPEED_ROUND' | 'HIGH_STAKES' | 'NO_ABILITIES';

export const EVENT_IDS = [
  'TAX_DAY',
  'DOUBLE_TROUBLE',
  'TRUST_ISSUES',
  'REVERSE_PSYCHOLOGY',
  'IDENTITY_CRISIS',
  'RICH_GET_RICHER',
  'SILENT_TREATMENT',
  'CHAOS_VOTE',
] as const;
export type EventId = (typeof EVENT_IDS)[number];

export const OBJECTIVE_IDS = [
  'OPPORTUNIST',
  'TRAITOR',
  'SURVIVOR',
  'GHOST',
  'COLLECTOR',
  'MANIPULATOR',
  'GAMBLER',
  'ORACLE',
  'LIAR',
  'SABOTEUR',
] as const;
export type ObjectiveId = (typeof OBJECTIVE_IDS)[number];

export const PHASES = [
  'LOBBY',
  'READY_CHECK',
  'INITIALIZING',
  'OBJECTIVES',
  'ROUND_INTRO',
  'CHALLENGE',
  'RESOLUTION',
  'REVEAL',
  'SCORE_UPDATE',
  'FINAL_SCORING',
  'RESULTS',
  'CLOSED',
] as const;
export type Phase = (typeof PHASES)[number];

export type ConnectionStatus = 'connected' | 'disconnected' | 'left';
export type RewardProfile = 'STANDARD' | 'HIGH_ROLLER' | 'SLOW_BURN';

/* =========================================================================
 * Configuration
 * ======================================================================= */

export interface GameConfig {
  totalRounds: number;
  minPlayers: number;
  maxPlayers: number;
  startingCoinsOptions: number[];
  coinToPointRate: number;
  allowNegativeScore: boolean;
  phaseDurationsMs: { objectives: number; roundIntro: number; reveal: number; scoreUpdate: number };
  /** Multiplies every challenge stage duration (use <1 in tests / dev). */
  stageDurationScale: number;
  categoryMultiplier: Record<ChallengeCategory, number>;
  challengeWeights: Record<string, number>;
  objectiveRewards: Record<1 | 2 | 3, number>;
  collectorTarget: number;
  eventProbability: number;
  maxEventsPerMatch: number;
  modifierProbability: number;
  reconnectGraceMs: number;
  maxSuggestionsPerRound: number;
  maxActiveAlliancesPerPlayer: number;
  allianceLifetimeRounds: number;
  swapMaxTransfer: number;
}

/* =========================================================================
 * Scoring
 * ======================================================================= */

export type DeltaSource = 'challenge' | 'objective' | 'event' | 'ability';

/** What a challenge/event returns: an *intent* to change score or coins. */
export interface RawDelta {
  playerId: PlayerId;
  points: number;
  coins: number;
  reason: string;
}

/** A delta as actually applied (clamped, scaled) and stored in score history. */
export interface ScoreDelta extends RawDelta {
  source: DeltaSource;
  round: number;
  scoreAfter: number;
  coinsAfter: number;
}

/* =========================================================================
 * Challenge contract
 * ======================================================================= */

export interface RevealLine {
  playerId?: PlayerId;
  text: string;
}

export interface Reveal {
  headline: string;
  lines: RevealLine[];
  /** Structured data for the reveal animation (decisions, cards, options...). */
  data: any;
}

export interface RoundFacts {
  /** Explicit betrayals of a trusting partner (Prisoner's Dilemma, pacts...). */
  betrayals: Array<{ betrayer: PlayerId; victim: PlayerId }>;
  /** Any hostile act at a specific player (votes against, betrayals). Alliance betrayal is derived from this. */
  hostile: Array<{ actor: PlayerId; target: PlayerId }>;
  /** Pacts formed this round; become alliances. */
  pacts: Array<[PlayerId, PlayerId]>;
  correctPredictions: Record<PlayerId, number>;
  votesReceived: Record<PlayerId, number>;
  votedOut: PlayerId[];
  fooled: Record<PlayerId, number>;
  highRiskWins: PlayerId[];
  highRiskLosses: PlayerId[];
  riskWins: PlayerId[];
  riskLosses: PlayerId[];
}

export interface Resolution {
  deltas: RawDelta[];
  reveal: Reveal;
  facts: Partial<RoundFacts>;
  winners: PlayerId[];
}

export interface ChallengeSetup {
  /** Visible to everyone in the room. */
  public: any;
  /** Server-only (e.g. the real answer, coin flips). Never sent to clients. */
  hidden: any;
  /** Per-player private data (e.g. a dealt card). Only that player may see it. */
  secret: Record<PlayerId, any>;
}

export interface ChallengeCtx {
  round: number;
  stageId: string;
  /** Participants in this round (everyone who has not left). */
  players: PlayerId[];
  scores: Record<PlayerId, number>;
  coins: Record<PlayerId, number>;
  setup: ChallengeSetup;
  /** stageId -> playerId -> payload (null = no action). Defaults are already filled in at resolve time. */
  subs: Record<string, Record<PlayerId, any>>;
  /** Independent deterministic RNG stream for a purpose. */
  rng: (label: string) => Rng;
  config: GameConfig;
}

export interface StageDef {
  id: string;
  label: string;
  durationSec: number;
  /** Which players act in this stage. Default: all participants. */
  actors?: (ctx: ChallengeCtx) => PlayerId[];
}

export interface ChallengeDefinition {
  id: string;
  name: string;
  description: string;
  category: ChallengeCategory;
  minPlayers: number;
  maxPlayers: number;
  instructions: string[];
  stages: StageDef[];
  /** Abilities that may be used during this challenge. Anything missing is locked (never bypass challenge rules). */
  allowedAbilities: AbilityId[];
  /** True if the single-stage payload can be "suggested" to others (used by the Manipulator objective). */
  suggestable: boolean;
  /** Human-readable behaviour for players who do not act in time. */
  failureBehaviour: string;
  /** Selection weight (balance later without code changes). */
  weight: number;
  setup?(ctx: ChallengeCtx): Partial<ChallengeSetup>;
  /** Return an error message, or null when the payload is valid. MUST treat payload as untrusted. */
  validate(ctx: ChallengeCtx, stageId: string, playerId: PlayerId, payload: any): string | null;
  /** Payload used for players who miss the deadline or are bombed. null = no action. */
  defaultPayload(ctx: ChallengeCtx, stageId: string, playerId: PlayerId): any;
  /** Called when a stage closes; may publish new public/hidden data for the next stage. */
  onStageEnd?(ctx: ChallengeCtx, stageId: string): { public?: any; hidden?: any; secret?: Record<PlayerId, any> };
  resolve(ctx: ChallengeCtx): Resolution;
  /** A valid payload for simulated players / tests. */
  botPayload(ctx: ChallengeCtx, stageId: string, playerId: PlayerId, rng: Rng): any;
}

/* =========================================================================
 * Objectives
 * ======================================================================= */

export type ObjectiveStatus = 'in_progress' | 'completed' | 'failed';

export interface PlayerRoundRecord {
  round: number;
  category: ChallengeCategory;
  isVoteRound: boolean;
  scoreAfter: number;
  coinsAfter: number;
  rank: number;
  isLast: boolean;
  hasMostCoins: boolean;
  wonChallenge: boolean;
  pointsGained: number;
  pointsLost: number;
  votedOut: boolean;
  votesReceived: number;
  correctPredictions: number;
  betrayals: number;
  timesBetrayed: number;
  allianceBetrayals: number;
  successfulAllianceBetrayals: number;
  manipulatedPlayers: PlayerId[];
  fooled: number;
  sabotagesLanded: number;
  sabotagesBlocked: number;
  timesSabotaged: number;
  highRiskWins: number;
  riskWins: number;
  riskLosses: number;
  afk: boolean;
}

export interface ObjectiveEvalInput {
  /** Records from the round the objective was acquired onwards. */
  records: PlayerRoundRecord[];
  isFinal: boolean;
  playerCount: number;
  config: GameConfig;
}

export interface ObjectiveEvalResult {
  status: ObjectiveStatus;
  progress: number;
  target: number;
}

export interface ObjectiveDefinition {
  id: ObjectiveId;
  name: string;
  description: string;
  difficulty: 1 | 2 | 3;
  /** Coarse hint revealed by the SPY ability (never the exact objective). */
  tag: 'greed' | 'social' | 'risk' | 'stealth' | 'combat';
  minPlayers: number;
  isFeasible(schedule: RoundPlan[], playerCount: number): boolean;
  evaluate(input: ObjectiveEvalInput): ObjectiveEvalResult;
}

/* =========================================================================
 * Events
 * ======================================================================= */

export interface EventCtx {
  round: number;
  players: PlayerId[];
  scores: Record<PlayerId, number>;
  coins: Record<PlayerId, number>;
  /** Best -> worst by current standing. */
  ranking: PlayerId[];
  activeAlliances: Alliance[];
  rng: Rng;
  config: GameConfig;
}

export interface EventEffect {
  announcement: string;
  deltas: RawDelta[];
  /** Multiplies positive challenge points this round. */
  rewardMultiplier?: number;
  chatDisabled?: boolean;
  wanted?: PlayerId;
  chaosVote?: boolean;
  revealAlliances?: boolean;
  objectiveSwap?: [PlayerId, PlayerId];
  chargeGrants?: Array<{ playerId: PlayerId; ability: AbilityId; amount: number }>;
}

export interface EventDefinition {
  id: EventId;
  name: string;
  description: string;
  minPlayers: number;
  earliestRound: number;
  latestRound: number;
  incompatibleWith: EventId[];
  duration: 'instant' | 'round';
  /** Dynamic eligibility at the moment the event would trigger. */
  isEligible(ctx: EventCtx): boolean;
  apply(ctx: EventCtx): EventEffect;
}

/* =========================================================================
 * Alliances
 * ======================================================================= */

export type AllianceKind = 'protect' | 'vote_against' | 'no_sabotage' | 'coin_offer' | 'pact';

export interface Alliance {
  id: string;
  kind: AllianceKind;
  members: PlayerId[];
  /** Members who have accepted (the proposer is counted automatically). */
  accepted: PlayerId[];
  status: 'pending' | 'active' | 'betrayed' | 'ended' | 'declined';
  origin: 'declared' | 'pact';
  createdRound: number;
  /** Public once revealed by the Trust Issues event. */
  public: boolean;
  /** For vote_against: the declared target. */
  target?: PlayerId;
}

export interface AllianceBetrayal {
  round: number;
  allianceId: string;
  betrayer: PlayerId;
  victim: PlayerId;
  success: boolean;
}

/* =========================================================================
 * Match state (fully JSON-serialisable: stored in Postgres JSONB)
 * ======================================================================= */

export interface PlayerState {
  id: PlayerId;
  name: string;
  avatar: string;
  score: number;
  coins: number;
  items: number;
  charges: Record<AbilityId, number>;
  shieldActive: boolean;
  connection: ConnectionStatus;
  disconnectedAt: number | null;
  objectiveId: ObjectiveId;
  objectiveSinceRound: number;
  objectiveStatus: ObjectiveStatus;
  objectiveCompletedRound: number | null;
  objectiveRewardPaid: boolean;
}

export interface MatchRules {
  startingCoins: number;
  boostedAbility: AbilityId;
  rewardProfile: RewardProfile;
}

export interface RoundPlan {
  round: number;
  challengeId: string;
  modifiers: ModifierId[];
  eventId: EventId | null;
}

export interface AbilityUse {
  user: PlayerId;
  ability: AbilityId;
  target: PlayerId | null;
  stageId: string;
  at: number;
  blocked: boolean;
}

export interface SpyReport {
  target: PlayerId;
  round: number;
  coins: number;
  score: number;
  totalCharges: number;
  hasActed: boolean;
  objectiveHint: string;
}

export interface FeedEntry {
  at: number;
  text: string;
}

export interface Suggestion {
  from: PlayerId;
  to: PlayerId;
  payload: any;
  at: number;
}

export interface RoundFlags {
  rewardMultiplier: number;
  chatDisabled: boolean;
  wanted: PlayerId | null;
  chaosVote: boolean;
}

export interface RoundRuntime {
  round: number;
  challengeId: string;
  modifiers: ModifierId[];
  eventId: EventId | null;
  eventAnnouncement: string | null;
  flags: RoundFlags;
  stageIndex: number;
  stageDeadline: number | null;
  participants: PlayerId[];
  setup: ChallengeSetup;
  subs: Record<string, Record<PlayerId, any>>;
  subMeta: Record<string, Record<PlayerId, { at: number; auto: boolean; reason?: 'missing' | 'bombed'; key?: string }>>;
  bombed: Record<string, PlayerId[]>;
  abilityUses: AbilityUse[];
  usedAbility: Record<PlayerId, true>;
  suggestions: Suggestion[];
  chaosNominations: Record<PlayerId, PlayerId>;
  notices: Record<PlayerId, string[]>;
  intel: Record<PlayerId, SpyReport[]>;
  feed: FeedEntry[];
  hostile: Array<{ actor: PlayerId; target: PlayerId }>;
  resolved: boolean;
}

export interface RoundResult {
  round: number;
  challengeId: string;
  challengeName: string;
  category: ChallengeCategory;
  modifiers: ModifierId[];
  eventId: EventId | null;
  eventAnnouncement: string | null;
  reveal: Reveal;
  winners: PlayerId[];
  deltas: ScoreDelta[];
  abilityLog: AbilityUse[];
  manipulations: Array<{ from: PlayerId; to: PlayerId }>;
  allianceBetrayals: AllianceBetrayal[];
  scoreboard: Array<{ playerId: PlayerId; score: number; coins: number; rank: number }>;
}

export interface TimelineEntry {
  at: number;
  round: number;
  type: string;
  text: string;
  playerIds?: PlayerId[];
}

export interface Award {
  id: string;
  name: string;
  description: string;
  playerId: PlayerId;
  value: number;
}

export interface FinalRankEntry {
  playerId: PlayerId;
  rank: number;
  score: number;
  coins: number;
  coinBonus: number;
  total: number;
  objectiveId: ObjectiveId;
  objectiveCompleted: boolean;
  objectiveReward: number;
}

export interface FinalResults {
  ranking: FinalRankEntry[];
  winners: PlayerId[];
  awards: Award[];
}

export interface MatchState {
  /** Incremented on every mutation; used for optimistic concurrency in the DB layer. */
  version: number;
  matchId: string;
  seed: string;
  config: GameConfig;
  rules: MatchRules;
  phase: Phase;
  phaseDeadline: number | null;
  round: number;
  totalRounds: number;
  playerOrder: PlayerId[];
  players: Record<PlayerId, PlayerState>;
  schedule: RoundPlan[];
  runtime: RoundRuntime | null;
  results: RoundResult[];
  playerRounds: Record<PlayerId, PlayerRoundRecord[]>;
  scoreHistory: ScoreDelta[];
  alliances: Alliance[];
  allianceBetrayals: AllianceBetrayal[];
  timeline: TimelineEntry[];
  final: FinalResults | null;
  startedAt: number;
  completedAt: number | null;
}

/* =========================================================================
 * Engine API results
 * ======================================================================= */

export type ErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_A_PLAYER'
  | 'WRONG_PHASE'
  | 'WRONG_STAGE'
  | 'NOT_AN_ACTOR'
  | 'DEADLINE_PASSED'
  | 'DUPLICATE_SUBMISSION'
  | 'INVALID_PAYLOAD'
  | 'ABILITY_LOCKED'
  | 'NO_CHARGES'
  | 'ABILITY_ALREADY_USED'
  | 'INVALID_TARGET'
  | 'NOT_ALLOWED'
  | 'NOT_FOUND';

export interface EngineError {
  code: ErrorCode;
  message: string;
}

export type Outcome =
  | { ok: true; state: MatchState; events: TimelineEntry[]; noop?: boolean }
  | { ok: false; error: EngineError };

export interface PlayerInput {
  id: PlayerId;
  name: string;
  avatar: string;
}
