import type { ChallengeDefinition, PlayerId } from '../../types';
import { ALL_ABILITIES, Ledger, NO_SWAP, emptyFacts, isInt, isObj, simpleReveal } from './helpers';

/* ---------------------------------------------------------------------------
 * CATEGORY 4 - RISK
 * All randomness comes from the server's seeded streams (one per player).
 * ------------------------------------------------------------------------- */

/** DOUBLE OR NOTHING: wager coins on a 50/50 flip. */
const doubleOrNothing: ChallengeDefinition = {
  id: 'double-or-nothing',
  name: 'Double or Nothing',
  description: 'Wager coins on a coin flip. Win and double down. Lose and weep.',
  category: 'RISK',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Wager 0 to 3 of your coins (you cannot wager more than you have).',
    'The server flips a coin for each wager.',
    'Win: +2 points per coin wagered and you keep your coins plus the same amount. Lose: lose the coins and 1 point per coin.',
    'A wager of 3 is a high-risk bet.',
  ],
  stages: [{ id: 'main', label: 'Place your wager', durationSec: 25 }],
  // Wagering depends on current coins, so SWAP is locked.
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: 'Absent players wager nothing.',
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload) || !isInt(payload.wager, 0, 3)) return 'Wager a whole number from 0 to 3.';
    return payload.wager <= (ctx.coins[playerId] ?? 0) ? null : 'You cannot wager more coins than you have.';
  },
  defaultPayload: () => ({ wager: 0 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const flips: Array<{ playerId: PlayerId; wager: number; won: boolean }> = [];
    for (const p of ctx.players) {
      const wager = Math.min(ctx.subs.main?.[p]?.wager ?? 0, ctx.coins[p] ?? 0);
      if (wager <= 0) continue;
      const won = ctx.rng(`flip:${p}`).chance(0.5);
      flips.push({ playerId: p, wager, won });
      if (won) {
        ledger.add(p, 2 * wager, `Won the flip (wagered ${wager})`, wager);
        facts.riskWins.push(p);
        if (wager === 3) facts.highRiskWins.push(p);
      } else {
        ledger.add(p, -wager, `Lost the flip (wagered ${wager})`, -wager);
        facts.riskLosses.push(p);
        if (wager === 3) facts.highRiskLosses.push(p);
      }
    }
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts, reveal: simpleReveal('The flips', ledger, { flips }) };
  },
  botPayload: (ctx, _s, p, rng) => ({ wager: rng.int(0, Math.min(3, ctx.coins[p] ?? 0)) }),
};

/** HIGH STAKES: pick a risk tier. */
const TIERS = {
  SAFE: { chance: 1, win: 1, lose: 0 },
  MEDIUM: { chance: 0.6, win: 3, lose: -1 },
  HIGH: { chance: 0.3, win: 6, lose: -2 },
} as const;

const highStakes: ChallengeDefinition = {
  id: 'high-stakes',
  name: 'High Stakes',
  description: 'Play it safe, take a medium risk, or go for glory.',
  category: 'RISK',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: ['SAFE: guaranteed +1.', 'MEDIUM: 60% chance of +3, otherwise -1.', 'HIGH: 30% chance of +6, otherwise -2.'],
  stages: [{ id: 'main', label: 'Choose your risk', durationSec: 20 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players take the SAFE option.',
  weight: 1,
  validate: (_c, _s, _p, payload) => (isObj(payload) && typeof payload.tier === 'string' && payload.tier in TIERS ? null : 'Choose SAFE, MEDIUM or HIGH.'),
  defaultPayload: () => ({ tier: 'SAFE' }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const rolls: Array<{ playerId: PlayerId; tier: string; won: boolean | null }> = [];
    for (const p of ctx.players) {
      const tier = (ctx.subs.main?.[p]?.tier ?? 'SAFE') as keyof typeof TIERS;
      const t = TIERS[tier];
      if (tier === 'SAFE') {
        ledger.add(p, t.win, 'Played it safe');
        rolls.push({ playerId: p, tier, won: null });
        continue;
      }
      const won = ctx.rng(`roll:${p}`).chance(t.chance);
      rolls.push({ playerId: p, tier, won });
      ledger.add(p, won ? t.win : t.lose, `${tier} risk ${won ? 'paid off' : 'backfired'}`);
      (won ? facts.riskWins : facts.riskLosses).push(p);
      if (tier === 'HIGH') (won ? facts.highRiskWins : facts.highRiskLosses).push(p);
    }
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts, reveal: simpleReveal('Fortune decides', ledger, { rolls }) };
  },
  botPayload: (_c, _s, _p, rng) => ({ tier: rng.pick(['SAFE', 'MEDIUM', 'HIGH']) }),
};

/** THE VAULT: open it and the payout depends on how many others did too. */
const theVault: ChallengeDefinition = {
  id: 'the-vault',
  name: 'The Vault',
  description: 'Open the vault alone and get rich. Crowd it and trip the alarm.',
  category: 'RISK',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Secretly choose OPEN or PASS. Passing always earns +1.',
    'Exactly one opener: +6 jackpot.',
    'Two openers: +1 each. Three or more: the alarm trips and each opener loses 2.',
  ],
  stages: [{ id: 'main', label: 'Open or pass', durationSec: 25 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players PASS.',
  weight: 1,
  validate: (_c, _s, _p, payload) => (isObj(payload) && typeof payload.open === 'boolean' ? null : 'Choose OPEN or PASS.'),
  defaultPayload: () => ({ open: false }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const openers = ctx.players.filter((p) => ctx.subs.main?.[p]?.open === true);
    for (const p of ctx.players) {
      if (!openers.includes(p)) ledger.add(p, 1, 'Passed safely');
      else if (openers.length === 1) {
        ledger.add(p, 6, 'Cracked the vault alone');
        facts.riskWins.push(p);
        facts.highRiskWins.push(p);
      } else if (openers.length === 2) ledger.add(p, 1, 'Shared the loot');
      else {
        ledger.add(p, -2, 'The alarm tripped');
        facts.riskLosses.push(p);
        facts.highRiskLosses.push(p);
      }
    }
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts, reveal: simpleReveal(`${openers.length} opened the vault`, ledger, { openers }) };
  },
  botPayload: (_c, _s, _p, rng) => ({ open: rng.chance(0.3) }),
};

const LOTTERY_CAP = 8;

/** THE LOTTERY: buy tickets with coins. One winner takes the pot. */
const theLottery: ChallengeDefinition = {
  id: 'the-lottery',
  name: 'The Lottery',
  description: 'Buy tickets with your coins. One draw. One winner.',
  category: 'RISK',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Buy 0 to 3 tickets, each costing one coin.',
    'One ticket is drawn at random. The winner takes 2 points per ticket sold (max 8).',
    'More tickets = better odds, but every ticket is a coin you will not get back.',
  ],
  stages: [{ id: 'main', label: 'Buy tickets', durationSec: 25 }],
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: 'Absent players buy no tickets.',
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload) || !isInt(payload.tickets, 0, 3)) return 'Buy 0 to 3 tickets.';
    return payload.tickets <= (ctx.coins[playerId] ?? 0) ? null : 'You cannot buy more tickets than you have coins.';
  },
  defaultPayload: () => ({ tickets: 0 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const tickets: Record<PlayerId, number> = {};
    for (const p of ctx.players) {
      const t = Math.min(ctx.subs.main?.[p]?.tickets ?? 0, ctx.coins[p] ?? 0);
      if (t > 0) tickets[p] = t;
    }
    const holders = Object.keys(tickets);
    const total = holders.reduce((a, p) => a + (tickets[p] as number), 0);
    let winner: PlayerId | null = null;
    if (total > 0) {
      winner = ctx.rng('draw').weighted(holders, (p) => tickets[p] as number);
      for (const p of holders) ledger.add(p, 0, `Bought ${tickets[p]} ticket(s)`, -(tickets[p] as number));
      ledger.add(winner, Math.min(LOTTERY_CAP, 2 * total), 'Won the lottery');
      facts.riskWins.push(winner);
      for (const p of holders) if (p !== winner) facts.riskLosses.push(p);
    }
    return { deltas: ledger.lines, winners: winner ? [winner] : [], facts, reveal: simpleReveal(winner ? 'We have a winner!' : 'Nobody bought a ticket', ledger, { tickets, winner, total }) };
  },
  botPayload: (ctx, _s, p, rng) => ({ tickets: rng.int(0, Math.min(3, ctx.coins[p] ?? 0)) }),
};

export const RISK_CHALLENGES: ChallengeDefinition[] = [doubleOrNothing, highStakes, theVault, theLottery];
