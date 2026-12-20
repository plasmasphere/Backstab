import type { EventCtx, EventDefinition, EventEffect, EventId, PlayerId, RawDelta, RoundPlan } from '../../types';
import { EVENT_IDS } from '../../types';
import type { Rng } from '../randomization/rng';

/**
 * Chaos event engine. Each event declares eligibility, trigger window,
 * duration, state changes, scoring impact and incompatibilities. The effects
 * are returned as data; the match orchestrator applies them.
 */

const lowest = (ctx: EventCtx): PlayerId => ctx.ranking[ctx.ranking.length - 1] as PlayerId;
const leader = (ctx: EventCtx): PlayerId => ctx.ranking[0] as PlayerId;

export const EVENTS: Record<EventId, EventDefinition> = {
  TAX_DAY: {
    id: 'TAX_DAY',
    name: 'Tax Day',
    description: 'Everyone loses one coin.',
    minPlayers: 2,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: [],
    duration: 'instant',
    isEligible: (ctx) => ctx.players.some((p) => (ctx.coins[p] ?? 0) > 0),
    apply: (ctx): EventEffect => ({
      announcement: 'TAX DAY! Everyone pays one coin to the house.',
      deltas: ctx.players.map((playerId): RawDelta => ({ playerId, points: 0, coins: -1, reason: 'Tax Day' })),
    }),
  },
  DOUBLE_TROUBLE: {
    id: 'DOUBLE_TROUBLE',
    name: 'Double Trouble',
    description: 'Points won in this round\'s challenge are doubled.',
    minPlayers: 2,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: [],
    duration: 'round',
    isEligible: () => true,
    apply: () => ({ announcement: 'DOUBLE TROUBLE! Rewards are doubled this round.', deltas: [], rewardMultiplier: 2 }),
  },
  TRUST_ISSUES: {
    id: 'TRUST_ISSUES',
    name: 'Trust Issues',
    description: 'All active alliances become public knowledge.',
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ['IDENTITY_CRISIS'],
    duration: 'instant',
    isEligible: (ctx) => ctx.activeAlliances.length > 0,
    apply: () => ({ announcement: 'TRUST ISSUES! Every alliance is now public.', deltas: [], revealAlliances: true }),
  },
  REVERSE_PSYCHOLOGY: {
    id: 'REVERSE_PSYCHOLOGY',
    name: 'Reverse Psychology',
    description: 'The lowest-ranked player gets +2 coins and a free SHIELD charge.',
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ['RICH_GET_RICHER'],
    duration: 'instant',
    isEligible: (ctx) => (ctx.scores[leader(ctx)] ?? 0) > (ctx.scores[lowest(ctx)] ?? 0),
    apply: (ctx): EventEffect => {
      const p = lowest(ctx);
      return {
        announcement: 'REVERSE PSYCHOLOGY! The player in last place gets a helping hand.',
        deltas: [{ playerId: p, points: 0, coins: 2, reason: 'Reverse Psychology' }],
        chargeGrants: [{ playerId: p, ability: 'SHIELD', amount: 1 }],
      };
    },
  },
  IDENTITY_CRISIS: {
    id: 'IDENTITY_CRISIS',
    name: 'Identity Crisis',
    description: 'Two players secretly swap their objectives.',
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 3,
    incompatibleWith: ['TRUST_ISSUES'],
    duration: 'instant',
    isEligible: (ctx) => ctx.players.length >= 3,
    apply: (ctx): EventEffect => {
      const [a, b] = ctx.rng.sample(ctx.players, 2) as [PlayerId, PlayerId];
      return { announcement: 'IDENTITY CRISIS! Two players have swapped objectives. Check your mission.', deltas: [], objectiveSwap: [a, b] };
    },
  },
  RICH_GET_RICHER: {
    id: 'RICH_GET_RICHER',
    name: 'Rich Get Richer',
    description: 'The leader gains +3 points but becomes WANTED: no shield protects them this round.',
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ['REVERSE_PSYCHOLOGY'],
    duration: 'round',
    isEligible: () => true,
    apply: (ctx): EventEffect => {
      const p = leader(ctx);
      return {
        announcement: 'RICH GET RICHER! The leader gets a bonus... and a target on their back.',
        deltas: [{ playerId: p, points: 3, coins: 0, reason: 'Rich Get Richer' }],
        wanted: p,
      };
    },
  },
  SILENT_TREATMENT: {
    id: 'SILENT_TREATMENT',
    name: 'Silent Treatment',
    description: 'Chat is disabled during this round\'s decisions.',
    minPlayers: 2,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ['CHAOS_VOTE'],
    duration: 'round',
    isEligible: () => true,
    apply: () => ({ announcement: 'SILENT TREATMENT! No talking this round.', deltas: [], chatDisabled: true }),
  },
  CHAOS_VOTE: {
    id: 'CHAOS_VOTE',
    name: 'Chaos Vote',
    description: 'Everyone may secretly nominate a player. The most-nominated player loses 2 points.',
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ['SILENT_TREATMENT'],
    duration: 'round',
    isEligible: (ctx) => ctx.players.length >= 3,
    apply: () => ({ announcement: 'CHAOS VOTE! Secretly nominate someone. The most-nominated player pays.', deltas: [], chaosVote: true }),
  },
};

export const getEvent = (id: EventId): EventDefinition => EVENTS[id];

export function areCompatible(a: EventId, b: EventId): boolean {
  return !EVENTS[a].incompatibleWith.includes(b) && !EVENTS[b].incompatibleWith.includes(a);
}

/**
 * Choose which rounds get an event. Events never repeat, never pair with an
 * incompatible event anywhere in the same match, and respect min players and
 * round windows. Dynamic conditions (e.g. "an alliance exists") are re-checked
 * when the round starts; an ineligible event is simply skipped.
 */
export function scheduleEvents(rng: Rng, schedule: RoundPlan[], playerCount: number, probability: number, maxEvents: number): RoundPlan[] {
  const chosen: EventId[] = [];
  return schedule.map((plan) => {
    if (chosen.length >= maxEvents || !rng.chance(probability)) return plan;
    const options = EVENT_IDS.filter(
      (id) =>
        EVENTS[id].minPlayers <= playerCount &&
        plan.round >= EVENTS[id].earliestRound &&
        plan.round <= EVENTS[id].latestRound &&
        !chosen.includes(id) &&
        chosen.every((c) => areCompatible(c, id)),
    );
    if (options.length === 0) return plan;
    const eventId = rng.pick(options);
    chosen.push(eventId);
    return { ...plan, eventId };
  });
}

/** Chaos Vote resolution: most-nominated loses 2 (ties: each loses 1); nominators of a loser gain 1. */
export function resolveChaosVote(nominations: Record<PlayerId, PlayerId>): { deltas: RawDelta[]; losers: PlayerId[]; counts: Record<PlayerId, number> } {
  const counts: Record<PlayerId, number> = {};
  for (const t of Object.values(nominations)) counts[t] = (counts[t] ?? 0) + 1;
  const best = Math.max(0, ...Object.values(counts));
  const losers = best > 0 ? Object.keys(counts).filter((k) => counts[k] === best) : [];
  const deltas: RawDelta[] = [];
  for (const l of losers) deltas.push({ playerId: l, points: losers.length === 1 ? -2 : -1, coins: 0, reason: 'Chaos Vote' });
  for (const [nominator, target] of Object.entries(nominations)) {
    if (losers.includes(target)) deltas.push({ playerId: nominator, points: 1, coins: 0, reason: 'Nominated the Chaos Vote loser' });
  }
  return { deltas, losers, counts };
}
