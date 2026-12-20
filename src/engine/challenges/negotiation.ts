import type { ChallengeDefinition, PlayerId } from '../../types';
import { ALL_ABILITIES, Ledger, NO_SWAP, emptyFacts, groupPlayers, isInt, isObj, isPlayerId, simpleReveal } from './helpers';

/* ---------------------------------------------------------------------------
 * CATEGORY 3 - NEGOTIATION
 * (Players negotiate over chat / presets; these challenges settle the deals.)
 * ------------------------------------------------------------------------- */

const POT = 6;

/** THE DEAL (ultimatum): one proposes a split, the other accepts or kills it. */
const theDeal: ChallengeDefinition = {
  id: 'the-deal',
  name: 'The Deal',
  description: 'Split a pot of 6 points. Propose fairly... or lowball and pray.',
  category: 'NEGOTIATION',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'You are paired up. One player proposes how many of the 6 points to give the other.',
    'The other then accepts or rejects.',
    'Accepted: the pot is split as proposed. Rejected: both get nothing.',
    'An odd player out gets a bye (+1).',
  ],
  stages: [
    { id: 'propose', label: 'Make an offer', durationSec: 30, actors: (ctx) => (ctx.setup.public.groups as PlayerId[][]).map((g) => g[0] as PlayerId) },
    { id: 'respond', label: 'Accept or reject', durationSec: 25, actors: (ctx) => (ctx.setup.public.groups as PlayerId[][]).map((g) => g[1] as PlayerId) },
  ],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: false,
  failureBehaviour: 'A missing proposer offers a fair 3. A missing responder accepts any offer of 2 or more.',
  weight: 1,
  setup(ctx) {
    const { groups, solo } = groupPlayers(ctx.rng('groups'), ctx.players, 'solo');
    return { public: { pot: POT, groups, solo }, hidden: {}, secret: {} };
  },
  validate(_ctx, stageId, _pid, payload) {
    if (!isObj(payload)) return 'Invalid submission.';
    if (stageId === 'propose') return isInt(payload.offer, 0, POT) ? null : `Offer a whole number from 0 to ${POT}.`;
    return typeof payload.accept === 'boolean' ? null : 'Accept or reject.';
  },
  defaultPayload(ctx, stageId, playerId) {
    if (stageId === 'propose') return { offer: 3 };
    const offer = ctx.setup.public.offers?.[playerId]?.offer ?? 0;
    return { accept: offer >= 2 };
  },
  onStageEnd(ctx, stageId) {
    if (stageId !== 'propose') return {};
    const offers: Record<PlayerId, { proposer: PlayerId; offer: number }> = {};
    for (const g of ctx.setup.public.groups as PlayerId[][]) {
      const [proposer, responder] = g as [PlayerId, PlayerId];
      offers[responder] = { proposer, offer: ctx.subs.propose?.[proposer]?.offer ?? 3 };
    }
    return { public: { offers } };
  },
  resolve(ctx) {
    const ledger = new Ledger();
    const deals: Array<{ proposer: PlayerId; responder: PlayerId; offer: number; accepted: boolean }> = [];
    for (const [responder, o] of Object.entries(ctx.setup.public.offers ?? {}) as Array<[PlayerId, { proposer: PlayerId; offer: number }]>) {
      const accepted = ctx.subs.respond?.[responder]?.accept === true;
      deals.push({ proposer: o.proposer, responder, offer: o.offer, accepted });
      if (accepted) {
        ledger.add(o.proposer, POT - o.offer, 'Deal accepted');
        ledger.add(responder, o.offer, 'Deal accepted');
      }
    }
    if (ctx.setup.public.solo) ledger.add(ctx.setup.public.solo, 1, 'Bye round');
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal('Deals struck (and broken)', ledger, { deals, solo: ctx.setup.public.solo }),
    };
  },
  botPayload(ctx, stageId, playerId, rng) {
    if (stageId === 'propose') return { offer: rng.int(1, 5) };
    return { accept: (ctx.setup.public.offers?.[playerId]?.offer ?? 0) >= rng.int(1, 3) };
  },
};

/** THE PACT: name a partner and promise to honour the pact... then choose whether you really will. */
const thePact: ChallengeDefinition = {
  id: 'the-pact',
  name: 'The Pact',
  description: 'Name a partner. If they name you back, you have a pact. Honour it or stab them.',
  category: 'NEGOTIATION',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Secretly name one partner and decide whether you will HONOUR or BREAK a pact with them.',
    'If you name each other, you have a pact. Both honour: +3 each. One breaks: they take +5, the honest one loses 2. Both break: nothing.',
    'No pact? Naming no one earns a safe +1. Naming someone who did not name you earns 0.',
  ],
  stages: [{ id: 'main', label: 'Name your partner', durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players name nobody and earn nothing.',
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload) || typeof payload.honor !== 'boolean') return 'Choose honour or break.';
    if (payload.partner === null) return null;
    return isPlayerId(ctx, payload.partner) && payload.partner !== playerId ? null : 'Pick another player, or nobody.';
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const choice = (p: PlayerId) => ctx.subs.main?.[p] as { partner: PlayerId | null; honor: boolean } | null | undefined;
    const paired = new Set<PlayerId>();
    const pacts: Array<{ a: PlayerId; b: PlayerId; aHonors: boolean; bHonors: boolean }> = [];

    for (const a of ctx.players) {
      const ca = choice(a);
      const b = ca?.partner;
      if (!ca || !b || paired.has(a)) continue;
      const cb = choice(b);
      if (!cb || cb.partner !== a || paired.has(b)) continue;
      paired.add(a);
      paired.add(b);
      pacts.push({ a, b, aHonors: ca.honor, bHonors: cb.honor });
      facts.pacts.push([a, b]);
      if (ca.honor && cb.honor) {
        ledger.add(a, 3, 'Pact honoured');
        ledger.add(b, 3, 'Pact honoured');
      } else if (!ca.honor && !cb.honor) {
        facts.hostile.push({ actor: a, target: b }, { actor: b, target: a });
      } else {
        const [betrayer, victim] = ca.honor ? [b, a] : [a, b];
        ledger.add(betrayer, 5, 'Betrayed a pact partner');
        ledger.add(victim, -2, 'Betrayed by a pact partner');
        facts.betrayals.push({ betrayer, victim });
        facts.hostile.push({ actor: betrayer, target: victim });
      }
    }
    for (const p of ctx.players) {
      const c = choice(p);
      if (c && !c.partner) ledger.add(p, 1, 'Played it safe');
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts,
      reveal: simpleReveal('Pacts and betrayals', ledger, {
        pacts,
        choices: Object.fromEntries(ctx.players.map((p) => [p, choice(p) ?? null])),
      }),
    };
  },
  botPayload(ctx, _s, playerId, rng) {
    const others = ctx.players.filter((p) => p !== playerId);
    return { partner: rng.chance(0.75) && others.length ? rng.pick(others) : null, honor: rng.chance(0.6) };
  },
};

/** SPLIT THE POT: everyone claims a share; greed collapses the pot. */
const splitThePot: ChallengeDefinition = {
  id: 'split-the-pot',
  name: 'Split the Pot',
  description: 'Claim your share of a shared pot. If the table gets greedy, nobody eats.',
  category: 'NEGOTIATION',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'A shared pot is available (the size is shown).',
    'Everyone secretly claims 0-8 points.',
    'If total claims fit in the pot, everyone gets their claim. If not, everyone gets nothing and the greediest claimers lose 2.',
  ],
  stages: [{ id: 'main', label: 'Claim your share', durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players claim a modest 3.',
  weight: 1,
  setup: (ctx) => ({ public: { pot: 3 * ctx.players.length + 2 }, hidden: {}, secret: {} }),
  validate: (_c, _s, _p, payload) => (isObj(payload) && isInt(payload.claim, 0, 8) ? null : 'Claim a whole number from 0 to 8.'),
  defaultPayload: () => ({ claim: 3 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const pot = ctx.setup.public.pot as number;
    const claims = Object.fromEntries(ctx.players.map((p) => [p, (ctx.subs.main?.[p]?.claim ?? 0) as number]));
    const total = Object.values(claims).reduce((a, b) => a + b, 0);
    if (total <= pot) {
      for (const p of ctx.players) ledger.add(p, claims[p] as number, 'Claim honoured');
    } else {
      const max = Math.max(...Object.values(claims));
      for (const p of ctx.players) if (claims[p] === max && max > 0) ledger.add(p, -2, 'Too greedy: the pot collapsed');
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal(total <= pot ? 'The pot held!' : 'The pot collapsed!', ledger, { pot, total, claims }),
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ claim: rng.int(1, 6) }),
};

/** GIFT ECONOMY: spend a coin to give someone points. Reciprocity pays. */
const giftEconomy: ChallengeDefinition = {
  id: 'gift-economy',
  name: 'Gift Economy',
  description: 'Spend a coin to gift someone points. Mutual gifts earn a bonus. Trust the table... or hoard.',
  category: 'NEGOTIATION',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'You may give one coin to one other player.',
    'Each gift received is worth +2 points to the receiver.',
    'If two players gift each other, both get a +1 bonus.',
    'Gifts cost you a coin, so only the generous (and well-connected) profit.',
  ],
  stages: [{ id: 'main', label: 'Choose a gift', durationSec: 35 }],
  // Coin-based challenge: SWAP would bypass its coin rules.
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: 'Absent players give nothing.',
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload)) return 'Invalid submission.';
    if (payload.to === null) return null;
    if (!isPlayerId(ctx, payload.to) || payload.to === playerId) return 'Pick another player, or give nothing.';
    return (ctx.coins[playerId] ?? 0) >= 1 ? null : 'You need at least one coin to give a gift.';
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const gifts: Record<PlayerId, PlayerId> = {};
    for (const p of ctx.players) {
      const to = ctx.subs.main?.[p]?.to as PlayerId | null | undefined;
      if (to && (ctx.coins[p] ?? 0) >= 1) gifts[p] = to;
    }
    for (const [from, to] of Object.entries(gifts)) {
      ledger.add(from, 0, 'Gave a gift', -1);
      ledger.add(to, 2, 'Received a gift');
      if (gifts[to] === from) ledger.add(from, 1, 'Mutual gift bonus');
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal('Who gave to whom', ledger, { gifts }),
    };
  },
  botPayload(ctx, _s, playerId, rng) {
    const others = ctx.players.filter((p) => p !== playerId);
    return { to: rng.chance(0.6) && others.length && (ctx.coins[playerId] ?? 0) >= 1 ? rng.pick(others) : null };
  },
};

export const NEGOTIATION_CHALLENGES: ChallengeDefinition[] = [theDeal, thePact, splitThePot, giftEconomy];
