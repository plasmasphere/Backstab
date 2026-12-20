import type { ChallengeDefinition, PlayerId } from '../../types';
import { ALL_ABILITIES, Ledger, emptyFacts, groupPlayers, isInt, isObj, simpleReveal, topOf } from './helpers';

/* ---------------------------------------------------------------------------
 * CATEGORY 2 - PREDICTION
 * ------------------------------------------------------------------------- */

const PROMPTS = [
  { prompt: 'Pick a pizza topping', options: ['Pepperoni', 'Mushroom', 'Pineapple', 'Olives'] },
  { prompt: 'Pick a superpower', options: ['Flight', 'Invisibility', 'Time travel', 'Mind reading'] },
  { prompt: 'Pick a holiday', options: ['Beach', 'Mountains', 'City break', 'Road trip'] },
  { prompt: 'Pick a pet', options: ['Dog', 'Cat', 'Parrot', 'Goldfish'] },
  { prompt: 'Pick a movie night', options: ['Comedy', 'Horror', 'Sci-fi', 'Romance'] },
  { prompt: 'Pick a breakfast', options: ['Pancakes', 'Eggs', 'Cereal', 'Fruit'] },
  { prompt: 'Pick a season', options: ['Spring', 'Summer', 'Autumn', 'Winter'] },
  { prompt: 'Pick a game night staple', options: ['Cards', 'Board game', 'Video game', 'Charades'] },
];

const WORD_BANK = ['Ocean', 'Fire', 'Moon', 'Tiger', 'Pizza', 'Guitar', 'Castle', 'Rocket', 'Forest', 'Diamond', 'Bridge', 'Storm'];

/** READ YOUR FRIENDS: pick an option AND predict what your assigned friend picks. */
const readYourFriends: ChallengeDefinition = {
  id: 'read-your-friends',
  name: 'Read Your Friends',
  description: 'Pick an option, then predict what one specific friend will pick.',
  category: 'PREDICTION',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'Everyone picks their own favourite option.',
    'You are secretly assigned one friend. Predict their pick.',
    'Right prediction: +3. If someone mispredicts you, you earn +1 for being unreadable.',
  ],
  stages: [{ id: 'main', label: 'Pick & predict', durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players neither score nor can be scored on.',
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng('setup');
    const item = rng.pick(PROMPTS);
    const order = rng.shuffle(ctx.players);
    const secret: Record<PlayerId, { target: PlayerId }> = {};
    order.forEach((p, i) => {
      secret[p] = { target: order[(i + 1) % order.length] as PlayerId };
    });
    return { public: { prompt: item.prompt, options: item.options }, hidden: {}, secret };
  },
  validate(_ctx, _stage, _pid, payload) {
    return isObj(payload) && isInt(payload.choice, 0, 3) && isInt(payload.prediction, 0, 3) ? null : 'Pick an option and a prediction.';
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const correct: Record<PlayerId, number> = {};
    const outcomes: Array<{ predictor: PlayerId; target: PlayerId; predicted: number; actual: number | null; correct: boolean }> = [];
    for (const p of ctx.players) {
      const mine = ctx.subs.main?.[p];
      const target = ctx.setup.secret[p]?.target as PlayerId;
      const theirs = ctx.subs.main?.[target];
      if (!mine || !theirs) continue;
      const ok = mine.prediction === theirs.choice;
      outcomes.push({ predictor: p, target, predicted: mine.prediction, actual: theirs.choice, correct: ok });
      if (ok) {
        ledger.add(p, 3, `Read ${'their friend'} correctly`);
        correct[p] = 1;
      } else ledger.add(target, 1, 'Unpredictable');
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal('Who read whom?', ledger, {
        prompt: ctx.setup.public.prompt,
        options: ctx.setup.public.options,
        choices: Object.fromEntries(ctx.players.map((p) => [p, ctx.subs.main?.[p]?.choice ?? null])),
        outcomes,
      }),
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ choice: rng.int(0, 3), prediction: rng.int(0, 3) }),
};

/** MAJORITY RULES: pick an option and guess which option the room will favour. */
const majorityRules: ChallengeDefinition = {
  id: 'majority-rules',
  name: 'Majority Rules',
  description: 'Pick an option, and guess what the whole room will pick most.',
  category: 'PREDICTION',
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    'Pick the option you prefer.',
    'Also guess which option will be the most popular overall.',
    'Being in the majority: +2. A correct guess: +3. Ties count for every tied option.',
  ],
  stages: [{ id: 'main', label: 'Pick & guess', durationSec: 35 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players are ignored in the count and earn nothing.',
  weight: 1,
  setup(ctx) {
    const item = ctx.rng('setup').pick(PROMPTS);
    return { public: { prompt: item.prompt, options: item.options }, hidden: {}, secret: {} };
  },
  validate(_ctx, _stage, _pid, payload) {
    return isObj(payload) && isInt(payload.choice, 0, 3) && isInt(payload.guess, 0, 3) ? null : 'Pick an option and a guess.';
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const counts: Record<string, number> = {};
    for (const p of ctx.players) {
      const sub = ctx.subs.main?.[p];
      if (sub) counts[String(sub.choice)] = (counts[String(sub.choice)] ?? 0) + 1;
    }
    const majority = topOf(counts).map(Number);
    const correct: Record<PlayerId, number> = {};
    for (const p of ctx.players) {
      const sub = ctx.subs.main?.[p];
      if (!sub) continue;
      if (majority.includes(sub.choice)) ledger.add(p, 2, 'Picked with the majority');
      if (majority.includes(sub.guess)) {
        ledger.add(p, 3, 'Guessed the majority');
        correct[p] = 1;
      }
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal('The room has spoken', ledger, { prompt: ctx.setup.public.prompt, options: ctx.setup.public.options, counts, majority }),
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ choice: rng.int(0, 3), guess: rng.int(0, 3) }),
};

/** COIN ORACLE: the server flips N coins. Guess how many land heads. */
const coinOracle: ChallengeDefinition = {
  id: 'coin-oracle',
  name: 'Coin Oracle',
  description: 'The server flips a pile of coins in secret. How many landed heads?',
  category: 'PREDICTION',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'A number of coins are flipped in secret.',
    'Guess how many landed heads.',
    'Closest guess wins +4 (exact: +6). Within one counts as a successful prediction.',
  ],
  stages: [{ id: 'main', label: 'Guess the heads', durationSec: 25 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players do not guess.',
  weight: 1,
  setup(ctx) {
    const count = Math.min(20, Math.max(8, ctx.players.length * 3));
    const rng = ctx.rng('flips');
    const flips = Array.from({ length: count }, () => (rng.chance(0.5) ? 1 : 0));
    return { public: { coins: count }, hidden: { flips, heads: flips.reduce<number>((a, b) => a + b, 0) }, secret: {} };
  },
  validate(ctx, _s, _p, payload) {
    return isObj(payload) && isInt(payload.heads, 0, ctx.setup.public.coins) ? null : 'Guess a whole number of heads.';
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const heads = ctx.setup.hidden.heads as number;
    const guesses = ctx.players.filter((p) => ctx.subs.main?.[p]).map((p) => ({ p, d: Math.abs(ctx.subs.main![p].heads - heads) }));
    const best = guesses.length ? Math.min(...guesses.map((g) => g.d)) : null;
    const correct: Record<PlayerId, number> = {};
    for (const g of guesses) {
      if (g.d <= 1) correct[g.p] = 1;
      if (g.d === best) ledger.add(g.p, g.d === 0 ? 6 : 4, g.d === 0 ? 'Exact guess' : 'Closest guess');
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal(`${heads} of ${ctx.setup.public.coins} coins landed heads`, ledger, {
        flips: ctx.setup.hidden.flips,
        heads,
        guesses: Object.fromEntries(guesses.map((g) => [g.p, ctx.subs.main![g.p].heads])),
      }),
    };
  },
  botPayload(ctx, _s, _p, rng) {
    const n = ctx.setup.public.coins as number;
    return { heads: rng.int(Math.floor(n * 0.3), Math.ceil(n * 0.7)) };
  },
};

/** MIND MELD: paired players try to pick the same word without talking. */
const mindMeld: ChallengeDefinition = {
  id: 'mind-meld',
  name: 'Mind Meld',
  description: 'Think like your partner. Pick the same word without saying a thing.',
  category: 'PREDICTION',
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    'You are paired with another player (a trio if the count is odd).',
    'Everyone sees six words. Pick the one your partner will pick.',
    'Match your partner: +4 each. In a trio, all three matching earns +4; exactly two matching earns +2 for those two.',
  ],
  stages: [{ id: 'main', label: 'Pick a word', durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: 'Absent players do not pick; their group cannot match.',
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng('setup');
    const words = rng.sample(WORD_BANK, 6);
    const { groups } = groupPlayers(ctx.rng('groups'), ctx.players, 'triple');
    return { public: { words, groups }, hidden: {}, secret: {} };
  },
  validate: (_c, _s, _p, payload) => (isObj(payload) && isInt(payload.pick, 0, 5) ? null : 'Pick one of the six words.'),
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const correct: Record<PlayerId, number> = {};
    const groups = ctx.setup.public.groups as PlayerId[][];
    for (const g of groups) {
      const picks = g.map((p) => ({ p, pick: ctx.subs.main?.[p]?.pick as number | undefined })).filter((x) => x.pick !== undefined);
      const byWord: Record<number, PlayerId[]> = {};
      for (const x of picks) (byWord[x.pick as number] ??= []).push(x.p);
      for (const members of Object.values(byWord)) {
        if (g.length === 2 && members.length === 2) members.forEach((p) => (ledger.add(p, 4, 'Mind meld!'), (correct[p] = 1)));
        else if (g.length === 3 && members.length === 3) members.forEach((p) => (ledger.add(p, 4, 'Perfect trio'), (correct[p] = 1)));
        else if (g.length === 3 && members.length === 2) members.forEach((p) => (ledger.add(p, 2, 'Two of three'), (correct[p] = 1)));
      }
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal('Did you think alike?', ledger, {
        words: ctx.setup.public.words,
        groups: groups.map((g) => g.map((p) => ({ playerId: p, pick: ctx.subs.main?.[p]?.pick ?? null }))),
      }),
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ pick: rng.int(0, 5) }),
};

export const PREDICTION_CHALLENGES: ChallengeDefinition[] = [readYourFriends, majorityRules, coinOracle, mindMeld];
