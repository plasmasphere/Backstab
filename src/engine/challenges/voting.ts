import type { ChallengeDefinition, PlayerId } from '../../types';
import { ALL_ABILITIES, Ledger, emptyFacts, isObj, isPlayerId, simpleReveal, tally, topOf } from './helpers';

/* ---------------------------------------------------------------------------
 * CATEGORY 5 - VOTING
 * ------------------------------------------------------------------------- */

const validTarget = (ctx: Parameters<ChallengeDefinition['validate']>[0], pid: PlayerId, t: unknown): boolean =>
  isPlayerId(ctx, t) && t !== pid;

const randomVote = (ctx: Parameters<ChallengeDefinition['botPayload']>[0], me: PlayerId, rng: Parameters<ChallengeDefinition['botPayload']>[3]) =>
  rng.pick(ctx.players.filter((p) => p !== me));

/** THE COMMON ENEMY: the most-voted player takes the fall. */
const commonEnemy: ChallengeDefinition = {
  id: 'common-enemy',
  name: 'The Common Enemy',
  description: 'Nominate someone to take the fall. Majority wins. Hopefully it isn\'t you.',
  category: 'VOTING',
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    'Secretly vote for one other player.',
    'The most-voted player loses 4 points (a tie: each tied player loses 2).',
    'Anyone who voted for the player who took the fall earns +2.',
  ],
  stages: [{ id: 'main', label: 'Cast your vote', durationSec: 35 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players abstain.',
  weight: 1,
  validate: (ctx, _s, pid, payload) => (isObj(payload) && validTarget(ctx, pid, payload.target) ? null : 'Vote for another player.'),
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const votes = ctx.players.map((p) => [p, ctx.subs.main?.[p]?.target as PlayerId | undefined] as [PlayerId, PlayerId | undefined]);
    const counts = tally(votes);
    const top = topOf(counts);
    for (const t of top) ledger.add(t, top.length === 1 ? -4 : -2, 'Took the fall');
    for (const [voter, target] of votes) if (target && top.includes(target)) ledger.add(voter, 2, 'Voted with the majority');
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({
        votesReceived: counts,
        votedOut: top,
        hostile: votes.filter((v): v is [PlayerId, PlayerId] => !!v[1]).map(([actor, target]) => ({ actor, target })),
      }),
      reveal: simpleReveal(top.length ? 'The table has chosen' : 'Nobody voted', ledger, { votes: Object.fromEntries(votes), counts, top }),
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ target: randomVote(ctx, p, rng) }),
};

/** MOST TRUSTED: a positive vote; the winner is rewarded. */
const mostTrusted: ChallengeDefinition = {
  id: 'most-trusted',
  name: 'Most Trusted',
  description: 'Who deserves your trust? The table crowns one. (Or does it?)',
  category: 'VOTING',
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    'Secretly vote for the player you trust most.',
    'The most-trusted player earns +3 (ties share it).',
    'You earn +1 if you voted for the winner.',
  ],
  stages: [{ id: 'main', label: 'Cast your vote', durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players abstain.',
  weight: 1,
  validate: (ctx, _s, pid, payload) => (isObj(payload) && validTarget(ctx, pid, payload.target) ? null : 'Vote for another player.'),
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const votes = ctx.players.map((p) => [p, ctx.subs.main?.[p]?.target as PlayerId | undefined] as [PlayerId, PlayerId | undefined]);
    const counts = tally(votes);
    const top = topOf(counts);
    for (const t of top) ledger.add(t, 3, 'Most trusted');
    for (const [voter, target] of votes) if (target && top.includes(target)) ledger.add(voter, 1, 'Backed the winner');
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal(top.length ? 'The people\'s champion' : 'Nobody voted', ledger, { votes: Object.fromEntries(votes), counts, top }),
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ target: randomVote(ctx, p, rng) }),
};

/** EXILE: vote on whether the current leader should be exiled. */
const exile: ChallengeDefinition = {
  id: 'exile',
  name: 'Exile the Leader',
  description: 'The leader is in the dock. Does the table bring them down?',
  category: 'VOTING',
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    'The current leader is revealed. Everyone else votes YES (exile) or NO (spare).',
    'More than half the table voting YES exiles the leader: -4 for them, +1 for each YES voter.',
    'Otherwise the leader is spared: +2 for them, -1 for each YES voter.',
  ],
  stages: [{ id: 'main', label: 'Exile or spare', durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players vote to spare.',
  weight: 1,
  setup(ctx) {
    const top = Math.max(...ctx.players.map((p) => ctx.scores[p] ?? 0));
    const leaders = ctx.players.filter((p) => (ctx.scores[p] ?? 0) === top);
    return { public: { leader: ctx.rng('leader').pick(leaders) }, hidden: {}, secret: {} };
  },
  validate(ctx, _s, pid, payload) {
    if (!isObj(payload) || typeof payload.exile !== 'boolean') return 'Vote YES or NO.';
    return payload.exile && pid === ctx.setup.public.leader ? 'The leader cannot vote to exile themselves.' : null;
  },
  defaultPayload: () => ({ exile: false }),
  resolve(ctx) {
    const ledger = new Ledger();
    const leader = ctx.setup.public.leader as PlayerId;
    const yes = ctx.players.filter((p) => p !== leader && ctx.subs.main?.[p]?.exile === true);
    const exiled = yes.length > ctx.players.length / 2;
    if (exiled) {
      ledger.add(leader, -4, 'Exiled by the table');
      yes.forEach((p) => ledger.add(p, 1, 'Voted to exile'));
    } else {
      ledger.add(leader, 2, 'Spared by the table');
      yes.forEach((p) => ledger.add(p, -1, 'Tried to exile and failed'));
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({
        votedOut: exiled ? [leader] : [],
        votesReceived: yes.length ? { [leader]: yes.length } : {},
        hostile: yes.map((actor) => ({ actor, target: leader })),
      }),
      reveal: simpleReveal(exiled ? `${yes.length} voted: the leader is exiled` : 'The leader survives', ledger, { leader, yes, exiled }),
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ exile: p !== ctx.setup.public.leader && rng.chance(0.5) }),
};

/** SPOTLIGHT: reward one player and burden another. */
const spotlight: ChallengeDefinition = {
  id: 'spotlight',
  name: 'Spotlight',
  description: 'Crown a hero and name a burden. Two votes. Maximum drama.',
  category: 'VOTING',
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    'Secretly vote for one player to REWARD and a different player to BURDEN.',
    'The most-rewarded player earns +3. The most-burdened player loses 2. Ties share.',
  ],
  stages: [{ id: 'main', label: 'Reward & burden', durationSec: 35 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players abstain.',
  weight: 1,
  validate(ctx, pid, _p, payload) {
    void pid;
    return isObj(payload) && isPlayerId(ctx, payload.reward) && isPlayerId(ctx, payload.burden) && payload.reward !== payload.burden
      ? null
      : 'Pick two different players.';
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const rewards = tally(ctx.players.map((p) => [p, ctx.subs.main?.[p]?.reward] as [PlayerId, PlayerId | undefined]));
    const burdens = tally(ctx.players.map((p) => [p, ctx.subs.main?.[p]?.burden] as [PlayerId, PlayerId | undefined]));
    const topReward = topOf(rewards);
    const topBurden = topOf(burdens);
    topReward.forEach((p) => ledger.add(p, 3, 'Crowned the hero'));
    topBurden.forEach((p) => ledger.add(p, -2, 'Named the burden'));
    const hostile: Array<{ actor: PlayerId; target: PlayerId }> = [];
    for (const p of ctx.players) {
      const t = ctx.subs.main?.[p]?.burden as PlayerId | undefined;
      if (t) hostile.push({ actor: p, target: t });
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ votesReceived: burdens, votedOut: topBurden, hostile }),
      reveal: simpleReveal('Hero and burden', ledger, { rewards, burdens, topReward, topBurden }),
    };
  },
  botPayload(ctx, _s, p, rng) {
    const [reward, burden] = rng.sample(ctx.players.filter((x) => x !== p), 2);
    return { reward, burden };
  },
};

export const VOTING_CHALLENGES: ChallengeDefinition[] = [commonEnemy, mostTrusted, exile, spotlight];
