import type { MatchState, PlayerId, PlayerState, RoundResult, FinalResults, TimelineEntry, RoundRuntime } from '../types';
import { getChallenge } from './challenges/registry';
import { EVENTS } from './events/events';
import { OBJECTIVES, objectiveReward, evaluateObjective } from './objectives/objectives';
import { rankPlayers } from './scoring/scoring';

/**
 * What clients may see. These two functions are the ONLY way state leaves the
 * server: raw MatchState (objectives, hidden answers, others' submissions,
 * charges) is never sent.
 */

export interface PublicRoundView {
  round: number;
  challenge: { id: string; name: string; description: string; category: string; suggestable: boolean; instructions: string[]; stages: Array<{ id: string; label: string; durationSec: number }> };
  modifiers: string[];
  event: { id: string; name: string; description: string; announcement: string | null } | null;
  stage: { id: string; label: string; index: number; count: number; deadline: number | null } | null;
  /** Challenge-declared public data only (never hidden/secret). */
  data: unknown;
  actors: PlayerId[];
  /** Who has submitted the current stage (not WHAT they submitted). */
  submitted: PlayerId[];
  flags: { chatDisabled: boolean; wanted: PlayerId | null; chaosVote: boolean; rewardMultiplier: number };
  abilitiesAllowed: string[];
  feed: Array<{ at: number; text: string }>;
}

export interface PublicView {
  matchId: string;
  version: number;
  phase: MatchState['phase'];
  phaseDeadline: number | null;
  round: number;
  totalRounds: number;
  players: Array<{ id: PlayerId; name: string; avatar: string; score: number; coins: number; items: number; connection: string; rank: number }>;
  current: PublicRoundView | null;
  results: RoundResult[];
  alliances: Array<{ id: string; kind: string; members: PlayerId[]; status: string }>;
  timeline: TimelineEntry[];
  final: FinalResults | null;
}

export function getPublicView(s: MatchState): PublicView {
  const ranking = rankPlayers(s);
  const rt = s.runtime;
  const showCurrent = rt && ['ROUND_INTRO', 'CHALLENGE', 'RESOLUTION', 'REVEAL', 'SCORE_UPDATE'].includes(s.phase);
  return {
    matchId: s.matchId,
    version: s.version,
    phase: s.phase,
    phaseDeadline: s.phaseDeadline,
    round: s.round,
    totalRounds: s.totalRounds,
    players: s.playerOrder.map((id) => {
      const p = s.players[id] as PlayerState;
      return { id, name: p.name, avatar: p.avatar, score: p.score, coins: p.coins, items: p.items, connection: p.connection, rank: ranking.indexOf(id) + 1 };
    }),
    current: showCurrent && rt ? publicRound(s, rt) : null,
    results: s.results,
    alliances: s.alliances.filter((a) => a.public && (a.status === 'active' || a.status === 'betrayed')).map((a) => ({ id: a.id, kind: a.kind, members: a.members, status: a.status })),
    timeline: s.timeline,
    final: s.final,
  };
}

function publicRound(s: MatchState, rt: RoundRuntime): PublicRoundView {
  const def = getChallenge(rt.challengeId);
  const stage = s.phase === 'CHALLENGE' ? def.stages[rt.stageIndex] : undefined;
  const ev = rt.eventId ? EVENTS[rt.eventId] : null;
  return {
    round: rt.round,
    challenge: {
      id: def.id,
      name: def.name,
      description: def.description,
      category: def.category,
      suggestable: def.suggestable,
      instructions: def.instructions,
      stages: def.stages.map(({ id, label, durationSec }) => ({ id, label, durationSec })),
    },
    modifiers: rt.modifiers,
    event: ev ? { id: ev.id, name: ev.name, description: ev.description, announcement: rt.eventAnnouncement } : null,
    stage: stage ? { id: stage.id, label: stage.label, index: rt.stageIndex, count: def.stages.length, deadline: rt.stageDeadline } : null,
    data: rt.setup.public,
    actors: stage && stage.actors ? stage.actors({ ...ctxLite(s, rt) }) : rt.participants,
    submitted: stage ? Object.keys(rt.subs[stage.id] ?? {}).filter((p) => rt.subMeta[stage.id]?.[p] && !rt.subMeta[stage.id]?.[p]?.auto) : [],
    flags: { ...rt.flags },
    abilitiesAllowed: rt.modifiers.includes('NO_ABILITIES') ? [] : def.allowedAbilities,
    feed: rt.feed,
  };
}

// Minimal ctx for `actors()`; actors only read setup/players.
function ctxLite(s: MatchState, rt: RoundRuntime) {
  return {
    round: rt.round,
    stageId: '',
    players: rt.participants,
    scores: {},
    coins: {},
    setup: rt.setup,
    subs: rt.subs,
    rng: () => {
      throw new Error('rng unavailable in view');
    },
    config: s.config,
  };
}

export interface PrivateView extends PublicView {
  me: {
    id: PlayerId;
    objective: { id: string; name: string; description: string; difficulty: number; reward: number; status: string; progress: number; target: number };
    charges: PlayerState['charges'];
    shieldActive: boolean;
    /** Only this player's dealt secret data for the current round (e.g. their card). */
    secret: unknown;
    mySubmissions: Record<string, unknown>;
    notices: string[];
    intel: unknown[];
    suggestionsReceived: Array<{ from: PlayerId; payload: unknown }>;
    nomination: PlayerId | null;
    alliances: Array<{ id: string; kind: string; members: PlayerId[]; status: string; accepted: PlayerId[]; target?: PlayerId }>;
    abilityUsedThisRound: boolean;
  };
}

export function getPrivateView(s: MatchState, playerId: PlayerId): PrivateView | null {
  const p = s.players[playerId];
  if (!p) return null;
  const rt = s.runtime;
  const recs = (s.playerRounds[playerId] ?? []).filter((r) => r.round >= p.objectiveSinceRound);
  const ev = evaluateObjective(p.objectiveId, recs, false, s.playerOrder.length, s.config);
  const obj = OBJECTIVES[p.objectiveId];
  const inRound = !!rt && s.phase !== 'SCORE_UPDATE';
  const mySubs: Record<string, unknown> = {};
  if (rt) for (const [stage, subs] of Object.entries(rt.subs)) if (subs[playerId] !== undefined && !rt.subMeta[stage]?.[playerId]?.auto) mySubs[stage] = subs[playerId];
  return {
    ...getPublicView(s),
    me: {
      id: playerId,
      objective: { id: obj.id, name: obj.name, description: obj.description, difficulty: obj.difficulty, reward: objectiveReward(obj.id, s.config), status: p.objectiveStatus, progress: ev.progress, target: ev.target },
      charges: { ...p.charges },
      shieldActive: p.shieldActive,
      secret: inRound && rt ? (rt.setup.secret[playerId] ?? null) : null,
      mySubmissions: mySubs,
      notices: rt?.notices[playerId] ?? [],
      intel: rt?.intel[playerId] ?? [],
      suggestionsReceived: (rt?.suggestions ?? []).filter((x) => x.to === playerId).map((x) => ({ from: x.from, payload: x.payload })),
      nomination: rt?.chaosNominations[playerId] ?? null,
      alliances: s.alliances
        .filter((a) => a.members.includes(playerId) && a.status !== 'declined')
        .map((a) => ({ id: a.id, kind: a.kind, members: a.members, status: a.status, accepted: a.accepted, target: a.target })),
      abilityUsedThisRound: !!rt?.usedAbility[playerId],
    },
  };
}
