import type {
  Alliance,
  AllianceBetrayal,
  AllianceKind,
  EngineError,
  EventCtx,
  MatchRules,
  MatchState,
  Outcome,
  PlayerId,
  PlayerInput,
  PlayerRoundRecord,
  PlayerState,
  Phase,
  RoundPlan,
  RoundResult,
  RoundRuntime,
  ScoreDelta,
  GameConfig,
  ConnectionStatus,
  AbilityId,
} from '../types';
import { ABILITY_IDS } from '../types';
import { useAbility } from './abilities/abilities';
import { emptyFacts, canonical } from './challenges/helpers';
import { buildSchedule, getChallenge, selectChallenges, selectModifiers } from './challenges/registry';
import { currentDef, currentStage, makeCtx, stageActors } from './context';
import { EVENTS, resolveChaosVote, scheduleEvents } from './events/events';
import { assignObjectives, evaluateObjective, objectiveReward, OBJECTIVES } from './objectives/objectives';
import { rngFor } from './randomization/rng';
import { mergeConfig } from './rules/config';
import { applyDeltas } from './scoring/apply';
import { effectiveScore, rankPlayers, scaleChallengeDeltas } from './scoring/scoring';
import { assertTransition } from './state-machine/machine';
import { computeAwards } from './stats/stats';

const err = (code: EngineError['code'], message: string): EngineError => ({ code, message });
const fail = (code: EngineError['code'], message: string): Outcome => ({ ok: false, error: err(code, message) });

/* ------------------------------------------------------------------ */
/* Mutation wrapper: clone -> mutate -> bump version (atomic, pure API) */
/* ------------------------------------------------------------------ */

type Mutator = (s: MatchState) => EngineError | 'noop' | void;

function mutate(state: MatchState, fn: Mutator): Outcome {
  const s = structuredClone(state);
  const before = s.timeline.length;
  const result = fn(s);
  if (result === 'noop') return { ok: true, state, events: [], noop: true };
  if (result) return { ok: false, error: result };
  s.version += 1;
  return { ok: true, state: s, events: s.timeline.slice(before) };
}

function log(s: MatchState, now: number, type: string, text: string, playerIds?: PlayerId[]): void {
  s.timeline.push({ at: now, round: s.round, type, text, playerIds });
}

function enterPhase(s: MatchState, to: Phase, now: number, durationMs: number | null): void {
  assertTransition(s.phase, to);
  s.phase = to;
  s.phaseDeadline = durationMs === null ? null : now + durationMs;
}

const nameOf = (s: MatchState, id: PlayerId): string => s.players[id]?.name ?? id;

/* ------------------------------------------------------------------ */
/* Match creation                                                      */
/* ------------------------------------------------------------------ */

export interface CreateMatchInput {
  matchId: string;
  seed: string;
  players: PlayerInput[];
  config?: Partial<GameConfig>;
  now: number;
}

export function createMatch(input: CreateMatchInput): Outcome {
  const config = mergeConfig(input.config);
  const n = input.players.length;
  if (n < config.minPlayers || n > config.maxPlayers) return fail('INVALID_INPUT', `A match needs ${config.minPlayers}-${config.maxPlayers} players.`);
  const ids = input.players.map((p) => p.id);
  if (new Set(ids).size !== n || ids.some((id) => typeof id !== 'string' || !id)) return fail('INVALID_INPUT', 'Player ids must be unique, non-empty strings.');
  if (!input.seed) return fail('INVALID_INPUT', 'A match seed is required.');

  const seed = input.seed;
  const rulesRng = rngFor(seed, 'rules');
  const rules: MatchRules = {
    startingCoins: rulesRng.pick(config.startingCoinsOptions),
    boostedAbility: rulesRng.pick(ABILITY_IDS),
    rewardProfile: rulesRng.pick(['STANDARD', 'HIGH_ROLLER', 'SLOW_BURN'] as const),
  };

  const challengeIds = selectChallenges(rngFor(seed, 'challenges'), n, config.totalRounds, config);
  const modifiers = selectModifiers(rngFor(seed, 'modifiers'), config.totalRounds, config);
  let schedule: RoundPlan[] = buildSchedule(rngFor(seed, 'schedule'), challengeIds, modifiers);
  schedule = scheduleEvents(rngFor(seed, 'events'), schedule, n, config.eventProbability, config.maxEventsPerMatch);
  const objectives = assignObjectives(rngFor(seed, 'objectives'), ids, schedule);

  const players: Record<PlayerId, PlayerState> = {};
  for (const p of input.players) {
    const charges = Object.fromEntries(ABILITY_IDS.map((a) => [a, a === rules.boostedAbility ? 2 : 1])) as Record<AbilityId, number>;
    players[p.id] = {
      id: p.id,
      name: String(p.name).slice(0, 24),
      avatar: String(p.avatar).slice(0, 32),
      score: 0,
      coins: rules.startingCoins,
      items: 0,
      charges,
      shieldActive: false,
      connection: 'connected',
      disconnectedAt: null,
      objectiveId: objectives[p.id] as PlayerState['objectiveId'],
      objectiveSinceRound: 1,
      objectiveStatus: 'in_progress',
      objectiveCompletedRound: null,
      objectiveRewardPaid: false,
    };
  }

  const state: MatchState = {
    version: 1,
    matchId: input.matchId,
    seed,
    config,
    rules,
    phase: 'INITIALIZING',
    phaseDeadline: null,
    round: 0,
    totalRounds: config.totalRounds,
    playerOrder: ids,
    players,
    schedule,
    runtime: null,
    results: [],
    playerRounds: Object.fromEntries(ids.map((id) => [id, []])),
    scoreHistory: [],
    alliances: [],
    allianceBetrayals: [],
    timeline: [],
    final: null,
    startedAt: input.now,
    completedAt: null,
  };
  log(state, input.now, 'match_started', `Match started with ${n} players.`);
  enterPhase(state, 'OBJECTIVES', input.now, config.phaseDurationsMs.objectives);
  return { ok: true, state, events: state.timeline.slice() };
}

/* ------------------------------------------------------------------ */
/* Round lifecycle                                                     */
/* ------------------------------------------------------------------ */

function stageDurationMs(s: MatchState, rt: RoundRuntime, durationSec: number): number {
  const speed = rt.modifiers.includes('SPEED_ROUND') ? 0.6 : 1;
  return Math.max(1, Math.round(durationSec * 1000 * s.config.stageDurationScale * speed));
}

function activeCount(s: MatchState): number {
  return s.playerOrder.filter((id) => (s.players[id] as PlayerState).connection !== 'left').length;
}

function beginRound(s: MatchState, round: number, now: number): void {
  const plan = s.schedule[round - 1] as RoundPlan;
  const def = getChallenge(plan.challengeId);
  const participants = s.playerOrder.filter((id) => (s.players[id] as PlayerState).connection !== 'left');
  s.round = round;
  s.runtime = {
    round,
    challengeId: plan.challengeId,
    modifiers: plan.modifiers,
    eventId: null,
    eventAnnouncement: null,
    flags: { rewardMultiplier: 1, chatDisabled: false, wanted: null, chaosVote: false },
    stageIndex: 0,
    stageDeadline: null,
    participants,
    setup: { public: {}, hidden: {}, secret: {} },
    subs: {},
    subMeta: {},
    bombed: {},
    abilityUses: [],
    usedAbility: {},
    suggestions: [],
    chaosNominations: {},
    notices: {},
    intel: {},
    feed: [],
    hostile: [],
    resolved: false,
  };

  applyScheduledEvent(s, plan, now);

  const setup = def.setup?.(makeCtx(s, def.stages[0]?.id));
  if (setup) {
    const rt = s.runtime;
    rt.setup = { public: setup.public ?? {}, hidden: setup.hidden ?? {}, secret: setup.secret ?? {} };
  }
  log(s, now, 'round_start', `Round ${round}: ${def.name}`);
  enterPhase(s, 'ROUND_INTRO', now, s.config.phaseDurationsMs.roundIntro);
}

function applyScheduledEvent(s: MatchState, plan: RoundPlan, now: number): void {
  const rt = s.runtime as RoundRuntime;
  if (!plan.eventId) return;
  const def = EVENTS[plan.eventId];
  const ranking = rankPlayers(s).filter((id) => rt.participants.includes(id));
  const ctx: EventCtx = {
    round: rt.round,
    players: rt.participants,
    scores: Object.fromEntries(s.playerOrder.map((id) => [id, (s.players[id] as PlayerState).score])),
    coins: Object.fromEntries(s.playerOrder.map((id) => [id, (s.players[id] as PlayerState).coins])),
    ranking,
    activeAlliances: s.alliances.filter((a) => a.status === 'active'),
    rng: rngFor(s.seed, 'event', rt.round),
    config: s.config,
  };
  if (!def.isEligible(ctx)) return; // dynamic conditions not met: event quietly skipped
  const eff = def.apply(ctx);
  rt.eventId = def.id;
  rt.eventAnnouncement = eff.announcement;
  if (eff.rewardMultiplier) rt.flags.rewardMultiplier = eff.rewardMultiplier;
  if (eff.chatDisabled) rt.flags.chatDisabled = true;
  if (eff.wanted) rt.flags.wanted = eff.wanted;
  if (eff.chaosVote) rt.flags.chaosVote = true;
  applyDeltas(s, eff.deltas, 'event', rt.round);
  for (const g of eff.chargeGrants ?? []) (s.players[g.playerId] as PlayerState).charges[g.ability] += g.amount;
  if (eff.revealAlliances) for (const a of s.alliances) if (a.status === 'active') a.public = true;
  if (eff.objectiveSwap) {
    const [a, b] = eff.objectiveSwap.map((id) => s.players[id] as PlayerState) as [PlayerState, PlayerState];
    [a.objectiveId, b.objectiveId] = [b.objectiveId, a.objectiveId];
    for (const p of [a, b]) {
      p.objectiveSinceRound = rt.round;
      p.objectiveStatus = 'in_progress';
      p.objectiveCompletedRound = null;
    }
  }
  log(s, now, 'event', eff.announcement);
}

function startChallenge(s: MatchState, now: number): void {
  const rt = s.runtime as RoundRuntime;
  rt.stageIndex = 0;
  rt.stageDeadline = now + stageDurationMs(s, rt, currentStage(s).durationSec);
  enterPhase(s, 'CHALLENGE', now, null);
  s.phaseDeadline = rt.stageDeadline;
}

function stageComplete(s: MatchState): boolean {
  const rt = s.runtime as RoundRuntime;
  const stage = currentStage(s);
  const connected = stageActors(s).filter((p) => (s.players[p] as PlayerState).connection === 'connected');
  if (connected.length === 0) return false;
  return connected.every((p) => rt.subs[stage.id]?.[p] !== undefined);
}

function closeStage(s: MatchState, now: number): void {
  const rt = s.runtime as RoundRuntime;
  const def = currentDef(s);
  const stage = currentStage(s);
  const actors = stageActors(s);
  const subs = (rt.subs[stage.id] ??= {});
  const meta = (rt.subMeta[stage.id] ??= {});
  const bombed = rt.bombed[stage.id] ?? [];
  for (const pid of actors) {
    const isBombed = bombed.includes(pid);
    if (isBombed || subs[pid] === undefined) {
      subs[pid] = def.defaultPayload(makeCtx(s, stage.id), stage.id, pid) ?? null;
      meta[pid] = { at: now, auto: true, reason: isBombed ? 'bombed' : 'missing' };
    }
  }
  const extra = def.onStageEnd?.(makeCtx(s, stage.id), stage.id);
  if (extra) {
    rt.setup.public = { ...rt.setup.public, ...(extra.public ?? {}) };
    rt.setup.hidden = { ...rt.setup.hidden, ...(extra.hidden ?? {}) };
    rt.setup.secret = { ...rt.setup.secret, ...(extra.secret ?? {}) };
  }
  if (rt.stageIndex + 1 < def.stages.length) {
    rt.stageIndex += 1;
    rt.stageDeadline = now + stageDurationMs(s, rt, currentStage(s).durationSec);
    s.phaseDeadline = rt.stageDeadline;
  } else {
    resolveRound(s, now);
  }
}

/** Manipulation = target's FINAL submission equals the choice suggested to them, submitted after the suggestion. */
function computeManipulations(rt: RoundRuntime): Array<{ from: PlayerId; to: PlayerId }> {
  const out: Array<{ from: PlayerId; to: PlayerId }> = [];
  const stage = 'main';
  for (const sug of rt.suggestions) {
    const meta = rt.subMeta[stage]?.[sug.to];
    const sub = rt.subs[stage]?.[sug.to];
    if (!meta || meta.auto || sub == null || meta.at < sug.at) continue;
    if (canonical(sub) === canonical(sug.payload) && !out.some((m) => m.from === sug.from && m.to === sug.to)) out.push({ from: sug.from, to: sug.to });
  }
  return out;
}

function resolveRound(s: MatchState, now: number): void {
  enterPhase(s, 'RESOLUTION', now, null);
  const rt = s.runtime as RoundRuntime;
  if (rt.resolved) return;
  rt.resolved = true;
  const def = currentDef(s);
  const lastStage = def.stages[def.stages.length - 1]?.id as string;
  const res = def.resolve(makeCtx(s, lastStage));
  const facts = emptyFacts(res.facts);

  const scaled = scaleChallengeDeltas(res.deltas, def, s.config, s.rules.rewardProfile, rt.modifiers, rt.flags);
  applyDeltas(s, scaled, 'challenge', rt.round);

  if (rt.flags.chaosVote) {
    const cv = resolveChaosVote(rt.chaosNominations);
    applyDeltas(s, cv.deltas, 'event', rt.round);
    if (cv.losers.length) log(s, now, 'chaos_vote', `Chaos Vote: ${cv.losers.map((id) => nameOf(s, id)).join(', ')} took the hit.`, cv.losers);
  }

  const manipulations = computeManipulations(rt);

  for (const [a, b] of facts.pacts) {
    s.alliances.push({ id: `a${s.alliances.length + 1}`, kind: 'pact', members: [a, b], accepted: [a, b], status: 'active', origin: 'pact', createdRound: rt.round, public: false });
  }

  // Round point totals per player (challenge + ability sources) used to judge "successful" betrayal.
  const roundPoints: Record<PlayerId, number> = {};
  for (const d of s.scoreHistory) if (d.round === rt.round && (d.source === 'challenge' || d.source === 'ability')) roundPoints[d.playerId] = (roundPoints[d.playerId] ?? 0) + d.points;

  // Alliance betrayal: any hostile act between two members of an active alliance.
  const hostile = [...facts.hostile, ...rt.hostile];
  const found = new Map<string, { al: Alliance; actor: PlayerId; victim: PlayerId }>();
  for (const h of hostile) {
    const al = s.alliances.find((a) => a.status === 'active' && a.members.includes(h.actor) && a.members.includes(h.target));
    if (al) found.set(`${al.id}:${h.actor}>${h.target}`, { al, actor: h.actor, victim: h.target });
  }
  const betrayalsNew: AllianceBetrayal[] = [];
  for (const { al, actor, victim } of found.values()) {
    betrayalsNew.push({ round: rt.round, allianceId: al.id, betrayer: actor, victim, success: (roundPoints[actor] ?? 0) > (roundPoints[victim] ?? 0) });
  }
  for (const b of betrayalsNew) {
    (s.alliances.find((a) => a.id === b.allianceId) as Alliance).status = 'betrayed';
    log(s, now, 'betrayal', `${nameOf(s, b.betrayer)} betrayed ${nameOf(s, b.victim)}!`, [b.betrayer, b.victim]);
  }
  s.allianceBetrayals.push(...betrayalsNew);

  // Per-player round records (the single source for objectives, awards and statistics).
  const ranking = rankPlayers(s);
  const n = s.playerOrder.length;
  const eff = (id: PlayerId) => effectiveScore(s.players[id] as PlayerState, s.config);
  const minEff = Math.min(...s.playerOrder.map(eff));
  const maxCoins = Math.max(...s.playerOrder.map((id) => (s.players[id] as PlayerState).coins));
  const explicit = new Set(facts.betrayals.map((b) => `${b.betrayer}>${b.victim}`));
  const winners = res.winners.filter((id) => s.players[id]);

  for (const id of s.playerOrder) {
    const p = s.players[id] as PlayerState;
    const mine = s.scoreHistory.filter((d) => d.round === rt.round && d.playerId === id && d.source !== 'objective');
    const uses = rt.abilityUses;
    const landed = uses.filter((u) => u.user === id && (u.ability === 'BOMB' || u.ability === 'SWAP') && !u.blocked).length;
    const record: PlayerRoundRecord = {
      round: rt.round,
      category: def.category,
      isVoteRound: def.category === 'VOTING',
      scoreAfter: p.score,
      coinsAfter: p.coins,
      rank: ranking.indexOf(id) + 1,
      isLast: n >= 2 && eff(id) === minEff && s.playerOrder.filter((o) => eff(o) === minEff).length === 1,
      hasMostCoins: p.coins === maxCoins && s.playerOrder.filter((o) => (s.players[o] as PlayerState).coins === maxCoins).length === 1,
      wonChallenge: winners.includes(id),
      pointsGained: mine.filter((d) => d.points > 0).reduce((a, d) => a + d.points, 0),
      pointsLost: -mine.filter((d) => d.points < 0).reduce((a, d) => a + d.points, 0),
      votedOut: facts.votedOut.includes(id),
      votesReceived: facts.votesReceived[id] ?? 0,
      correctPredictions: facts.correctPredictions[id] ?? 0,
      betrayals:
        facts.betrayals.filter((b) => b.betrayer === id).length + betrayalsNew.filter((b) => b.betrayer === id && !explicit.has(`${b.betrayer}>${b.victim}`)).length,
      timesBetrayed: facts.betrayals.filter((b) => b.victim === id).length,
      allianceBetrayals: betrayalsNew.filter((b) => b.betrayer === id).length,
      successfulAllianceBetrayals: betrayalsNew.filter((b) => b.betrayer === id && b.success).length,
      manipulatedPlayers: manipulations.filter((m) => m.from === id).map((m) => m.to),
      fooled: facts.fooled[id] ?? 0,
      sabotagesLanded: landed,
      sabotagesBlocked: uses.filter((u) => u.target === id && u.blocked).length,
      timesSabotaged: uses.filter((u) => u.target === id && u.user !== id && !u.blocked && (u.ability === 'BOMB' || u.ability === 'SWAP')).length,
      highRiskWins: facts.highRiskWins.includes(id) ? 1 : 0,
      riskWins: facts.riskWins.includes(id) ? 1 : 0,
      riskLosses: facts.riskLosses.includes(id) ? 1 : 0,
      afk: Object.values(rt.subMeta).some((m) => m[id]?.auto && m[id]?.reason === 'missing'),
    };
    (s.playerRounds[id] as PlayerRoundRecord[]).push(record);
    p.items = (s.playerRounds[id] as PlayerRoundRecord[]).filter((r) => r.wonChallenge).length;
  }

  // Objective progress (recorded each round; rewards are paid at final scoring).
  for (const id of s.playerOrder) {
    const p = s.players[id] as PlayerState;
    const recs = (s.playerRounds[id] as PlayerRoundRecord[]).filter((r) => r.round >= p.objectiveSinceRound);
    const ev = evaluateObjective(p.objectiveId, recs, false, n, s.config);
    p.objectiveStatus = ev.status;
    if (ev.status === 'completed' && p.objectiveCompletedRound === null) p.objectiveCompletedRound = rt.round;
  }

  // Alliance housekeeping.
  for (const a of s.alliances) {
    if (a.status === 'pending') a.status = 'declined';
    else if (a.status === 'active' && rt.round >= a.createdRound + s.config.allianceLifetimeRounds) a.status = 'ended';
  }

  const roundDeltas: ScoreDelta[] = s.scoreHistory.filter((d) => d.round === rt.round);
  const result: RoundResult = {
    round: rt.round,
    challengeId: def.id,
    challengeName: def.name,
    category: def.category,
    modifiers: rt.modifiers,
    eventId: rt.eventId,
    eventAnnouncement: rt.eventAnnouncement,
    reveal: res.reveal,
    winners,
    deltas: roundDeltas,
    abilityLog: rt.abilityUses,
    manipulations,
    allianceBetrayals: betrayalsNew,
    scoreboard: ranking.map((id, i) => ({ playerId: id, score: (s.players[id] as PlayerState).score, coins: (s.players[id] as PlayerState).coins, rank: i + 1 })),
  };
  s.results.push(result);
  log(s, now, 'round_resolved', res.reveal.headline);
  enterPhase(s, 'REVEAL', now, s.config.phaseDurationsMs.reveal);
}

function finalize(s: MatchState, now: number): void {
  enterPhase(s, 'FINAL_SCORING', now, null);
  const n = s.playerOrder.length;
  for (const id of s.playerOrder) {
    const p = s.players[id] as PlayerState;
    const recs = (s.playerRounds[id] as PlayerRoundRecord[]).filter((r) => r.round >= p.objectiveSinceRound);
    const ev = evaluateObjective(p.objectiveId, recs, true, n, s.config);
    p.objectiveStatus = ev.status;
    if (ev.status === 'completed') {
      if (p.objectiveCompletedRound === null) p.objectiveCompletedRound = s.round;
      applyDeltas(s, [{ playerId: id, points: objectiveReward(p.objectiveId, s.config), coins: 0, reason: `Objective complete: ${OBJECTIVES[p.objectiveId].name}` }], 'objective', s.round);
      p.objectiveRewardPaid = true;
      log(s, now, 'objective', `${p.name} completed their secret objective: ${OBJECTIVES[p.objectiveId].name}!`, [id]);
    }
  }
  const ranking = rankPlayers(s);
  const ranks = Object.fromEntries(ranking.map((id, i) => [id, i + 1]));
  s.final = {
    ranking: ranking.map((id, i) => {
      const p = s.players[id] as PlayerState;
      const coinBonus = Math.floor(p.coins * s.config.coinToPointRate);
      return {
        playerId: id,
        rank: i + 1,
        score: p.score,
        coins: p.coins,
        coinBonus,
        total: p.score + coinBonus,
        objectiveId: p.objectiveId,
        objectiveCompleted: p.objectiveStatus === 'completed',
        objectiveReward: p.objectiveRewardPaid ? objectiveReward(p.objectiveId, s.config) : 0,
      };
    }),
    winners: [ranking[0] as PlayerId],
    awards: computeAwards(s, ranks),
  };
  s.completedAt = now;
  log(s, now, 'match_complete', `${nameOf(s, ranking[0] as PlayerId)} wins!`, [ranking[0] as PlayerId]);
  enterPhase(s, 'RESULTS', now, null);
}

/** Drive all time-based and completion-based transitions. Returns true if anything changed. */
function advance(s: MatchState, now: number): boolean {
  let changed = false;

  if (s.phase !== 'RESULTS' && s.phase !== 'CLOSED') {
    for (const id of s.playerOrder) {
      const p = s.players[id] as PlayerState;
      if (p.connection === 'disconnected' && p.disconnectedAt !== null && now - p.disconnectedAt >= s.config.reconnectGraceMs) {
        p.connection = 'left';
        log(s, now, 'player_left', `${p.name} left the match.`, [id]);
        changed = true;
      }
    }
  }

  for (let guard = 0; guard < 20; guard++) {
    const due = s.phaseDeadline !== null && now >= s.phaseDeadline;
    switch (s.phase) {
      case 'OBJECTIVES':
        if (!due) return changed;
        beginRound(s, 1, now);
        break;
      case 'ROUND_INTRO':
        if (!due) return changed;
        startChallenge(s, now);
        break;
      case 'CHALLENGE':
        if (!due && !stageComplete(s)) return changed;
        closeStage(s, now);
        break;
      case 'REVEAL':
        if (!due) return changed;
        enterPhase(s, 'SCORE_UPDATE', now, s.config.phaseDurationsMs.scoreUpdate);
        break;
      case 'SCORE_UPDATE':
        if (!due) return changed;
        if (s.round < s.totalRounds && activeCount(s) >= 2) beginRound(s, s.round + 1, now);
        else finalize(s, now);
        break;
      default:
        return changed;
    }
    changed = true;
  }
  return changed;
}

/* ------------------------------------------------------------------ */
/* Public actions                                                      */
/* ------------------------------------------------------------------ */

/** Advance time. Idempotent: calling it when nothing is due is a no-op (version unchanged). */
export function tick(state: MatchState, now: number): Outcome {
  return mutate(state, (s) => (advance(s, now) ? undefined : 'noop'));
}

export interface SubmitInput {
  playerId: PlayerId;
  stageId: string;
  payload: unknown;
  /** Client-generated idempotency key: retrying the same key is harmless. */
  key?: string;
}

export function submitAction(state: MatchState, input: SubmitInput, now: number): Outcome {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (s.phase !== 'CHALLENGE' || !rt || rt.resolved) return err('WRONG_PHASE', 'No decision is being collected right now.');
    const player = s.players[input.playerId];
    if (!player || !rt.participants.includes(input.playerId)) return err('NOT_A_PLAYER', 'You are not in this round.');
    const stage = currentStage(s);
    if (input.stageId !== stage.id) return err('WRONG_STAGE', 'That stage is not active.');
    if (!stageActors(s).includes(input.playerId)) return err('NOT_AN_ACTOR', 'You do not act in this stage.');
    if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err('DEADLINE_PASSED', 'Time is up for this stage.');

    const existing = rt.subs[stage.id]?.[input.playerId];
    if (existing !== undefined) {
      if (input.key && rt.subMeta[stage.id]?.[input.playerId]?.key === input.key) return 'noop';
      return err('DUPLICATE_SUBMISSION', 'You already submitted this stage.');
    }

    let payload: unknown;
    try {
      const json = JSON.stringify(input.payload);
      if (json === undefined || json.length > 2000) return err('INVALID_PAYLOAD', 'Invalid submission.');
      payload = JSON.parse(json);
    } catch {
      return err('INVALID_PAYLOAD', 'Invalid submission.');
    }
    let problem: string | null;
    try {
      problem = currentDef(s).validate(makeCtx(s, stage.id), stage.id, input.playerId, payload);
    } catch {
      problem = 'Invalid submission.';
    }
    if (problem) return err('INVALID_PAYLOAD', problem);

    (rt.subs[stage.id] ??= {})[input.playerId] = payload;
    (rt.subMeta[stage.id] ??= {})[input.playerId] = { at: now, auto: false, key: input.key };
    advance(s, now);
  });
}

export function useAbilityAction(state: MatchState, user: PlayerId, ability: AbilityId, target: PlayerId | null, now: number): Outcome {
  return mutate(state, (s) => useAbility(s, user, ability, target, now) ?? undefined);
}

/** Suggest a decision to another player. Adoption (their final choice matches) feeds the Manipulator objective. */
export function suggestDecision(state: MatchState, from: PlayerId, to: PlayerId, payload: unknown, now: number): Outcome {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (s.phase !== 'CHALLENGE' || !rt || rt.resolved) return err('WRONG_PHASE', 'Suggestions are only possible during a challenge.');
    const def = currentDef(s);
    if (!def.suggestable || currentStage(s).id !== 'main') return err('NOT_ALLOWED', 'You cannot suggest decisions in this challenge.');
    if (rt.flags.chatDisabled) return err('NOT_ALLOWED', 'Silent Treatment: no talking this round.');
    if (!rt.participants.includes(from) || !rt.participants.includes(to) || from === to) return err('INVALID_TARGET', 'Pick another player in this round.');
    if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err('DEADLINE_PASSED', 'Time is up.');
    if (rt.suggestions.filter((x) => x.from === from).length >= s.config.maxSuggestionsPerRound) return err('NOT_ALLOWED', 'No suggestions left this round.');
    if (rt.suggestions.some((x) => x.from === from && x.to === to)) return err('DUPLICATE_SUBMISSION', 'You already made a suggestion to that player.');
    let problem: string | null;
    try {
      problem = def.validate(makeCtx(s, 'main'), 'main', to, payload);
    } catch {
      problem = 'Invalid suggestion.';
    }
    if (problem) return err('INVALID_PAYLOAD', problem);
    rt.suggestions.push({ from, to, payload: JSON.parse(JSON.stringify(payload)), at: now });
  });
}

/** Chaos Vote side action: secretly nominate a player. */
export function nominate(state: MatchState, from: PlayerId, target: PlayerId, now: number): Outcome {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (s.phase !== 'CHALLENGE' || !rt || rt.resolved || !rt.flags.chaosVote) return err('NOT_ALLOWED', 'There is no Chaos Vote right now.');
    if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err('DEADLINE_PASSED', 'Time is up.');
    if (!rt.participants.includes(from) || !rt.participants.includes(target) || from === target) return err('INVALID_TARGET', 'Nominate another player.');
    if (rt.chaosNominations[from]) return err('DUPLICATE_SUBMISSION', 'You already nominated someone.');
    rt.chaosNominations[from] = target;
  });
}

/* ------------------------------ alliances ------------------------------ */

export function proposeAlliance(state: MatchState, proposer: PlayerId, members: PlayerId[], kind: AllianceKind, target: PlayerId | undefined, now: number): Outcome {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (!rt || rt.resolved || (s.phase !== 'ROUND_INTRO' && s.phase !== 'CHALLENGE')) return err('WRONG_PHASE', 'Alliances can be proposed during a round.');
    if (kind === 'pact' || !['protect', 'vote_against', 'no_sabotage', 'coin_offer'].includes(kind)) return err('INVALID_INPUT', 'Unknown alliance type.');
    const uniq = [...new Set(members)];
    if (uniq.length !== members.length || !uniq.includes(proposer) || uniq.length < 2 || uniq.length > 3) return err('INVALID_INPUT', 'An alliance has 2-3 distinct members including you.');
    if (!uniq.every((m) => rt.participants.includes(m))) return err('INVALID_TARGET', 'All members must be in this round.');
    if (kind === 'vote_against' && (!target || uniq.includes(target) || !rt.participants.includes(target))) return err('INVALID_TARGET', 'Pick a target outside the alliance.');
    for (const m of uniq) {
      const open = s.alliances.filter((a) => (a.status === 'active' || a.status === 'pending') && a.members.includes(m)).length;
      if (open >= s.config.maxActiveAlliancesPerPlayer) return err('NOT_ALLOWED', `${nameOf(s, m)} is already in too many alliances.`);
    }
    s.alliances.push({ id: `a${s.alliances.length + 1}`, kind, members: uniq, accepted: [proposer], status: 'pending', origin: 'declared', createdRound: rt.round, public: false, target });
    log(s, now, 'alliance_proposed', 'An alliance was proposed.');
  });
}

export function respondAlliance(state: MatchState, playerId: PlayerId, allianceId: string, accept: boolean, now: number): Outcome {
  return mutate(state, (s) => {
    const al = s.alliances.find((a) => a.id === allianceId);
    if (!al || al.status !== 'pending' || !al.members.includes(playerId)) return err('NOT_FOUND', 'No such pending alliance.');
    if (al.accepted.includes(playerId)) return err('DUPLICATE_SUBMISSION', 'You already accepted.');
    if (!accept) {
      al.status = 'declined';
      return;
    }
    al.accepted.push(playerId);
    if (al.members.every((m) => al.accepted.includes(m))) {
      al.status = 'active';
      log(s, now, 'alliance_formed', 'A secret alliance was formed.');
    }
  });
}

/* ------------------------------ connection ------------------------------ */

export function setConnection(state: MatchState, playerId: PlayerId, status: ConnectionStatus, now: number): Outcome {
  return mutate(state, (s) => {
    const p = s.players[playerId];
    if (!p) return err('NOT_A_PLAYER', 'Unknown player.');
    if (p.connection === 'left') return err('NOT_ALLOWED', 'That player has left the match.');
    if (p.connection === status) return 'noop';
    p.connection = status;
    p.disconnectedAt = status === 'disconnected' ? now : null;
    log(s, now, status === 'connected' ? 'player_reconnected' : status === 'left' ? 'player_left' : 'player_disconnected', `${p.name} ${status === 'connected' ? 'is back' : status === 'left' ? 'left the match' : 'lost connection'}.`, [playerId]);
    advance(s, now);
  });
}

/** After RESULTS: go back to the lobby for a rematch, or close the match. */
export function closeMatch(state: MatchState, mode: 'REMATCH' | 'EXIT', now: number): Outcome {
  return mutate(state, (s) => {
    if (s.phase !== 'RESULTS') return err('WRONG_PHASE', 'The match is not finished.');
    enterPhase(s, mode === 'REMATCH' ? 'LOBBY' : 'CLOSED', now, null);
  });
}
