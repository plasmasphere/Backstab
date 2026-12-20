import type { ChallengeDefinition, PlayerId } from '../../types';
import { ALL_ABILITIES, Ledger, NO_SWAP, emptyFacts, groupPlayers, isInt, isObj, simpleReveal } from './helpers';

/* ---------------------------------------------------------------------------
 * CATEGORY 6 - STRATEGY
 * ------------------------------------------------------------------------- */

/** THE PRISONER'S DILEMMA, in seeded pairs. An odd player out faces "the House". */
const prisonersDilemma: ChallengeDefinition = {
  id: 'prisoners-dilemma',
  name: "The Prisoner's Dilemma",
  description: 'TRUST or BETRAY your partner. Both trust and you both profit. Betray a trusting partner and you profit more...',
  category: 'STRATEGY',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'You are paired with another player. Secretly choose TRUST or BETRAY.',
    'Both TRUST: +3 each. You BETRAY a trusting partner: +5 for you, -2 for them. Both BETRAY: -1 each.',
    'An odd player out plays the House: TRUST earns +2, BETRAY earns +1.',
  ],
  stages: [{ id: 'main', label: 'Trust or betray', durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players TRUST.',
  weight: 1,
  setup(ctx) {
    const { groups, solo } = groupPlayers(ctx.rng('pairs'), ctx.players, 'solo');
    return { public: { groups, solo }, hidden: {}, secret: {} };
  },
  validate: (_c, _s, _p, payload) => (isObj(payload) && (payload.choice === 'TRUST' || payload.choice === 'BETRAY') ? null : 'Choose TRUST or BETRAY.'),
  defaultPayload: () => ({ choice: 'TRUST' }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const choiceOf = (p: PlayerId): 'TRUST' | 'BETRAY' => (ctx.subs.main?.[p]?.choice === 'BETRAY' ? 'BETRAY' : 'TRUST');
    const pairs: Array<{ a: PlayerId; b: PlayerId; aChoice: string; bChoice: string }> = [];
    for (const [a, b] of ctx.setup.public.groups as PlayerId[][]) {
      const ca = choiceOf(a as PlayerId);
      const cb = choiceOf(b as PlayerId);
      pairs.push({ a: a as PlayerId, b: b as PlayerId, aChoice: ca, bChoice: cb });
      if (ca === 'TRUST' && cb === 'TRUST') {
        ledger.add(a as PlayerId, 3, 'Mutual trust');
        ledger.add(b as PlayerId, 3, 'Mutual trust');
      } else if (ca === 'BETRAY' && cb === 'BETRAY') {
        ledger.add(a as PlayerId, -1, 'Mutual betrayal');
        ledger.add(b as PlayerId, -1, 'Mutual betrayal');
        facts.hostile.push({ actor: a as PlayerId, target: b as PlayerId }, { actor: b as PlayerId, target: a as PlayerId });
      } else {
        const [betrayer, victim] = ca === 'BETRAY' ? [a as PlayerId, b as PlayerId] : [b as PlayerId, a as PlayerId];
        ledger.add(betrayer, 5, 'Betrayed a trusting partner');
        ledger.add(victim, -2, 'Betrayed by their partner');
        facts.betrayals.push({ betrayer, victim });
        facts.hostile.push({ actor: betrayer, target: victim });
      }
    }
    const solo = ctx.setup.public.solo as PlayerId | null;
    if (solo) ledger.add(solo, choiceOf(solo) === 'TRUST' ? 2 : 1, `Played the House (${choiceOf(solo)})`);
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts,
      reveal: simpleReveal('Trust issues, resolved', ledger, { pairs, solo, soloChoice: solo ? choiceOf(solo) : null }),
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ choice: rng.chance(0.4) ? 'BETRAY' : 'TRUST' }),
};

/** STAG HUNT: cooperate for the big prize or safely take the hare. */
const stagHunt: ChallengeDefinition = {
  id: 'stag-hunt',
  name: 'Stag Hunt',
  description: 'Hunt the stag together for glory, or grab a safe hare. Enough hunters are needed.',
  category: 'STRATEGY',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Choose STAG or HARE secretly.',
    'HARE always earns +1.',
    'If at least 60% of the table hunts STAG, each stag hunter earns +4. Otherwise each stag hunter loses 1.',
  ],
  stages: [{ id: 'main', label: 'Stag or hare', durationSec: 25 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players take the HARE.',
  weight: 1,
  setup: (ctx) => ({ public: { threshold: Math.ceil(ctx.players.length * 0.6) }, hidden: {}, secret: {} }),
  validate: (_c, _s, _p, payload) => (isObj(payload) && (payload.hunt === 'STAG' || payload.hunt === 'HARE') ? null : 'Choose STAG or HARE.'),
  defaultPayload: () => ({ hunt: 'HARE' }),
  resolve(ctx) {
    const ledger = new Ledger();
    const threshold = ctx.setup.public.threshold as number;
    const stags = ctx.players.filter((p) => ctx.subs.main?.[p]?.hunt === 'STAG');
    const success = stags.length >= threshold;
    for (const p of ctx.players) {
      if (stags.includes(p)) ledger.add(p, success ? 4 : -1, success ? 'The stag hunt succeeded' : 'Hunted stag alone');
      else ledger.add(p, 1, 'Took the hare');
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal(success ? 'The stag is down!' : 'The stag escaped', ledger, { stags, threshold, success }),
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ hunt: rng.chance(0.55) ? 'STAG' : 'HARE' }),
};

/** BLOTTO (Resource Grab): split 6 troops across three territories. */
const ZONE_PRIZES = [2, 3, 4];
const TROOPS = 6;

const resourceGrab: ChallengeDefinition = {
  id: 'resource-grab',
  name: 'Resource Grab',
  description: 'Deploy 6 troops across three territories. Outnumber your rivals to claim them.',
  category: 'STRATEGY',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Split up to 6 troops across territories A, B and C worth 2, 3 and 4 points.',
    'In each territory the player with the most troops wins its prize (ties split, rounded down).',
  ],
  stages: [{ id: 'main', label: 'Deploy troops', durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players deploy 2/2/2.',
  weight: 1,
  validate(_c, _s, _p, payload) {
    if (!isObj(payload) || !Array.isArray(payload.alloc) || payload.alloc.length !== 3) return 'Deploy troops to all three territories.';
    if (!payload.alloc.every((n: unknown) => isInt(n, 0, TROOPS))) return 'Troop counts must be whole numbers.';
    return (payload.alloc as number[]).reduce((a, b) => a + b, 0) <= TROOPS ? null : `You only have ${TROOPS} troops.`;
  },
  defaultPayload: () => ({ alloc: [2, 2, 2] }),
  resolve(ctx) {
    const ledger = new Ledger();
    const allocs: Record<PlayerId, number[]> = {};
    for (const p of ctx.players) allocs[p] = ctx.subs.main?.[p]?.alloc ?? [0, 0, 0];
    const zones = ZONE_PRIZES.map((prize, z) => {
      const max = Math.max(...ctx.players.map((p) => (allocs[p] as number[])[z] as number));
      const winners = max > 0 ? ctx.players.filter((p) => (allocs[p] as number[])[z] === max) : [];
      const share = winners.length ? Math.floor(prize / winners.length) : 0;
      winners.forEach((p) => ledger.add(p, share, `Won territory ${'ABC'[z]}`));
      return { zone: 'ABC'[z], prize, winners, share };
    });
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts: emptyFacts(), reveal: simpleReveal('The battle map', ledger, { allocs, zones }) };
  },
  botPayload(_c, _s, _p, rng) {
    const alloc = [0, 0, 0];
    for (let i = 0; i < TROOPS; i++) alloc[rng.int(0, 2)]!++;
    return { alloc };
  },
};

/** SEALED AUCTION (Vickrey): highest bid wins and pays the second-highest bid. */
const sealedAuction: ChallengeDefinition = {
  id: 'sealed-auction',
  name: 'Sealed Auction',
  description: 'Bid coins on a 6-point prize. The winner pays only the second-highest bid.',
  category: 'STRATEGY',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Secretly bid 0 or more coins (up to what you hold).',
    'The highest bidder wins 6 points and pays the second-highest bid in coins (ties are broken at random).',
    'Everyone else keeps their coins.',
  ],
  stages: [{ id: 'main', label: 'Place your bid', durationSec: 30 }],
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: 'Absent players bid 0.',
  weight: 1,
  validate(ctx, _s, pid, payload) {
    const coins = ctx.coins[pid] ?? 0;
    return isObj(payload) && isInt(payload.bid, 0, coins) ? null : `Bid a whole number from 0 to ${coins}.`;
  },
  defaultPayload: () => ({ bid: 0 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const bids = ctx.players
      .map((p) => ({ p, bid: Math.min(ctx.subs.main?.[p]?.bid ?? 0, ctx.coins[p] ?? 0) }))
      .sort((a, b) => b.bid - a.bid);
    const top = bids.filter((b) => b.bid > 0 && b.bid === bids[0]?.bid);
    let winner: PlayerId | null = null;
    let price = 0;
    if (top.length > 0) {
      winner = ctx.rng('tiebreak').pick(top).p;
      // Vickrey: pay the highest bid among everyone else (bids are sorted descending).
      price = bids.find((b) => b.p !== winner)?.bid ?? 0;
      ledger.add(winner, 6, 'Won the auction', -price);
    }
    return {
      deltas: ledger.lines,
      winners: winner ? [winner] : [],
      facts: emptyFacts(),
      reveal: simpleReveal(winner ? 'Sold!' : 'No bids', ledger, { bids: Object.fromEntries(bids.map((b) => [b.p, b.bid])), winner, price }),
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ bid: rng.int(0, ctx.coins[p] ?? 0) }),
};

export const STRATEGY_CHALLENGES: ChallengeDefinition[] = [prisonersDilemma, stagHunt, resourceGrab, sealedAuction];
