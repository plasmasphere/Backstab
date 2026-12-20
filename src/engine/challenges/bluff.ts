import type { ChallengeDefinition, PlayerId } from '../../types';
import { ALL_ABILITIES, Ledger, cleanText, emptyFacts, isInt, isObj, isPlayerId, norm, simpleReveal } from './helpers';

/* ---------------------------------------------------------------------------
 * CATEGORY 1 - BLUFF
 * ------------------------------------------------------------------------- */

interface Option {
  id: string;
  text: string;
  authors: PlayerId[];
  isTruth: boolean;
}

const TRIVIA = [
  { q: 'What is a group of flamingos called?', a: 'A flamboyance' },
  { q: 'Which planet in our solar system has the longest day?', a: 'Venus' },
  { q: 'What is the national animal of Scotland?', a: 'The unicorn' },
  { q: 'Which country spans the most time zones, counting its overseas territories?', a: 'France' },
  { q: 'How many hearts does an octopus have?', a: 'Three' },
  { q: 'Which chemical element has the symbol W?', a: 'Tungsten' },
  { q: 'What is the smallest bone in the human body?', a: 'The stapes' },
  { q: 'Whose fingerprints are so similar to humans that they can confuse crime scenes?', a: 'The koala' },
  { q: 'What is the only mammal capable of true, sustained flight?', a: 'The bat' },
  { q: 'In what year did the Berlin Wall fall?', a: '1989' },
  { q: 'What is the hardest natural substance on Earth?', a: 'Diamond' },
  { q: 'Which ocean is the deepest?', a: 'The Pacific Ocean' },
];

const WORDS = [
  { q: 'What does "petrichor" mean?', a: 'The smell of rain on dry earth' },
  { q: 'What does "defenestration" mean?', a: 'Throwing someone out of a window' },
  { q: 'What does "limerence" mean?', a: 'The state of being obsessively infatuated with someone' },
  { q: 'What does "pareidolia" mean?', a: 'Seeing faces or patterns in random objects' },
  { q: 'What does "crepuscular" mean?', a: 'Active at twilight' },
  { q: 'What does "susurrus" mean?', a: 'A soft whispering or rustling sound' },
  { q: 'What does "sesquipedalian" mean?', a: 'Given to using very long words' },
  { q: 'What does "ultracrepidarian" mean?', a: 'Someone who gives opinions on things they know nothing about' },
  { q: 'What is a "phosphene"?', a: 'The light you see when you rub your closed eyes' },
  { q: 'What is an "aglet"?', a: 'The plastic tip on the end of a shoelace' },
  { q: 'What is a "mondegreen"?', a: 'A misheard word or lyric' },
  { q: 'What is a "syzygy"?', a: 'An alignment of three celestial bodies' },
];

function fakeAnswerChallenge(o: {
  id: string;
  name: string;
  description: string;
  bank: Array<{ q: string; a: string }>;
  correctPts: number;
  foolPts: number;
  instructions: string[];
}): ChallengeDefinition {
  return {
    id: o.id,
    name: o.name,
    description: o.description,
    category: 'BLUFF',
    minPlayers: 2,
    maxPlayers: 10,
    instructions: o.instructions,
    stages: [
      { id: 'write', label: 'Write a convincing fake', durationSec: 45 },
      { id: 'vote', label: 'Spot the real one', durationSec: 30 },
    ],
    allowedAbilities: [...ALL_ABILITIES],
    suggestable: false,
    failureBehaviour: 'No entry / no vote: absent players cannot fool anyone and cannot be fooled.',
    weight: 1,
    setup(ctx) {
      const item = ctx.rng('item').pick(o.bank);
      return { public: { prompt: item.q }, hidden: { truth: item.a }, secret: {} };
    },
    validate(ctx, stageId, playerId, payload) {
      if (!isObj(payload)) return 'Invalid submission.';
      if (stageId === 'write') return cleanText(payload.text, 60) === null ? 'Write between 1 and 60 characters.' : null;
      const options = (ctx.setup.hidden.options ?? []) as Option[];
      const opt = options.find((x) => x.id === payload.optionId);
      if (!opt) return 'Pick one of the listed answers.';
      if (opt.authors.includes(playerId)) return "You can't vote for your own answer.";
      return null;
    },
    defaultPayload: () => null,
    onStageEnd(ctx, stageId) {
      if (stageId !== 'write') return {};
      const options: Option[] = [{ id: '', text: ctx.setup.hidden.truth as string, authors: [], isTruth: true }];
      for (const pid of ctx.players) {
        const text = cleanText(ctx.subs.write?.[pid]?.text, 60);
        if (!text) continue;
        // Typing the real answer (or a duplicate) merges into the existing option instead of leaking it.
        const existing = options.find((x) => norm(x.text) === norm(text));
        if (existing) existing.authors.push(pid);
        else options.push({ id: '', text, authors: [pid], isTruth: false });
      }
      const shuffled = ctx.rng('options').shuffle(options).map((x, i) => ({ ...x, id: `o${i + 1}` }));
      return {
        hidden: { options: shuffled },
        public: { options: shuffled.map(({ id, text }) => ({ id, text })) },
      };
    },
    resolve(ctx) {
      const options = (ctx.setup.hidden.options ?? []) as Option[];
      const ledger = new Ledger();
      const fooled: Record<PlayerId, number> = {};
      const votesByOption: Record<string, PlayerId[]> = {};

      const truthOpt = options.find((x) => x.isTruth);
      for (const author of truthOpt?.authors ?? []) ledger.add(author, o.correctPts, 'Knew the real answer');

      for (const voter of ctx.players) {
        const sub = ctx.subs.vote?.[voter];
        const opt = sub ? options.find((x) => x.id === sub.optionId) : undefined;
        if (!opt) continue;
        (votesByOption[opt.id] ??= []).push(voter);
        if (opt.isTruth) ledger.add(voter, o.correctPts, 'Spotted the real answer');
        else
          for (const author of opt.authors) {
            ledger.add(author, o.foolPts, 'Fooled a player');
            fooled[author] = (fooled[author] ?? 0) + 1;
          }
      }

      return {
        deltas: ledger.lines,
        winners: ledger.winners(ctx.players),
        facts: emptyFacts({ fooled }),
        reveal: simpleReveal(`The real answer: ${ctx.setup.hidden.truth}`, ledger, {
          prompt: ctx.setup.public.prompt,
          truth: ctx.setup.hidden.truth,
          options: options.map((x) => ({ id: x.id, text: x.text, authors: x.authors, isTruth: x.isTruth, votes: votesByOption[x.id] ?? [] })),
        }),
      };
    },
    botPayload(ctx, stageId, _playerId, rng) {
      if (stageId === 'write') return { text: rng.pick(['Seven', 'A tiny llama', 'The moon', 'Nobody knows', 'Banana', 'Switzerland', 'Left-handed people']) };
      const options = ((ctx.setup.hidden.options ?? []) as Option[]).filter((x) => !x.authors.includes(_playerId));
      return options.length ? { optionId: rng.pick(options).id } : { optionId: 'none' };
    },
  };
}

const fakeExpert = fakeAnswerChallenge({
  id: 'fake-expert',
  name: 'The Fake Expert',
  description: 'Invent a believable answer. Then find the real one hiding among the fakes.',
  bank: TRIVIA,
  correctPts: 3,
  foolPts: 2,
  instructions: [
    'Everyone sees the same trivia question.',
    'Write a fake answer that sounds real.',
    'Then vote for the answer you think is genuine (not your own).',
    'Spotting the truth earns points. Every player you fool earns you points.',
  ],
});

const fakeDefinition = fakeAnswerChallenge({
  id: 'fake-definition',
  name: 'Fake Definition',
  description: 'A strange word. A pile of lies. One real definition.',
  bank: WORDS,
  correctPts: 2,
  foolPts: 3,
  instructions: [
    'You will see an obscure word.',
    'Write a convincing fake definition.',
    'Vote for the real definition. Fooling players pays better than guessing here.',
  ],
});

/* ---------------------------------------------------------------------------
 * POKER FACE: secret card, public claim, then call out the liar.
 * ------------------------------------------------------------------------- */

const pokerFace: ChallengeDefinition = {
  id: 'poker-face',
  name: 'Poker Face',
  description: 'You were dealt a secret card. Say HIGH or LOW. Lie if you dare. Then call out the liars.',
  category: 'BLUFF',
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    'Each player is secretly dealt a card from 1 to 10. HIGH means 6 or more.',
    'Publicly claim HIGH or LOW. You may lie.',
    'Then you may call out one other player you think lied.',
    'Catching a liar pays. Falsely accusing an honest player costs you. Uncalled liars profit.',
  ],
  stages: [
    { id: 'claim', label: 'Make your claim', durationSec: 25 },
    { id: 'call', label: 'Call out a liar', durationSec: 25 },
  ],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: false,
  failureBehaviour: 'Absent players claim truthfully and call nobody.',
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng('cards');
    const secret: Record<PlayerId, { card: number }> = {};
    for (const p of ctx.players) secret[p] = { card: rng.int(1, 10) };
    return { public: {}, hidden: {}, secret };
  },
  validate(ctx, stageId, playerId, payload) {
    if (!isObj(payload)) return 'Invalid submission.';
    if (stageId === 'claim') return payload.claim === 'HIGH' || payload.claim === 'LOW' ? null : 'Claim HIGH or LOW.';
    if (payload.target === null) return null;
    if (!isPlayerId(ctx, payload.target) || payload.target === playerId) return 'Pick another player, or pass.';
    return null;
  },
  defaultPayload(ctx, stageId, playerId) {
    if (stageId === 'claim') return { claim: (ctx.setup.secret[playerId]?.card ?? 1) >= 6 ? 'HIGH' : 'LOW' };
    return null;
  },
  resolve(ctx) {
    const ledger = new Ledger();
    const hostile: Array<{ actor: PlayerId; target: PlayerId }> = [];
    const fooled: Record<PlayerId, number> = {};
    const cards: Record<PlayerId, { card: number; claim: string; lied: boolean; calledBy: PlayerId[] }> = {};

    for (const p of ctx.players) {
      const card = ctx.setup.secret[p]?.card ?? 1;
      const claim = ctx.subs.claim?.[p]?.claim ?? (card >= 6 ? 'HIGH' : 'LOW');
      cards[p] = { card, claim, lied: (card >= 6 ? 'HIGH' : 'LOW') !== claim, calledBy: [] };
    }
    for (const caller of ctx.players) {
      const target = ctx.subs.call?.[caller]?.target as PlayerId | null | undefined;
      if (target && cards[target]) {
        (cards[target] as { calledBy: PlayerId[] }).calledBy.push(caller);
        hostile.push({ actor: caller, target });
      }
    }
    for (const p of ctx.players) {
      const c = cards[p]!;
      if (c.calledBy.length > 0) {
        if (c.lied) {
          ledger.add(p, -3, 'Caught lying');
          for (const caller of c.calledBy) ledger.add(caller, 2, 'Caught a liar');
        } else {
          ledger.add(p, Math.min(3, c.calledBy.length), 'Wrongly accused while honest');
          for (const caller of c.calledBy) ledger.add(caller, -2, 'Accused an honest player');
        }
      } else if (c.lied) {
        ledger.add(p, 3, 'Lied and got away with it');
        fooled[p] = ctx.players.length - 1;
      } else {
        ledger.add(p, 1, 'Honest and unchallenged');
      }
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ hostile, fooled }),
      reveal: simpleReveal('Cards on the table', ledger, { cards }),
    };
  },
  botPayload(ctx, stageId, playerId, rng) {
    if (stageId === 'claim') return { claim: rng.chance(0.6) ? ctx.setup.secret[playerId]?.card >= 6 ? 'HIGH' : 'LOW' : rng.pick(['HIGH', 'LOW']) };
    const others = ctx.players.filter((p) => p !== playerId);
    return { target: rng.chance(0.5) && others.length ? rng.pick(others) : null };
  },
};

/* ---------------------------------------------------------------------------
 * THE BAZAAR: advertise your secret treasure value, then buyers gamble on honesty.
 * ------------------------------------------------------------------------- */

const bazaar: ChallengeDefinition = {
  id: 'the-bazaar',
  name: 'The Bazaar',
  description: 'Everyone holds a treasure of secret value. Advertise it honestly... or not.',
  category: 'BLUFF',
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    'You secretly hold a treasure worth 1-10.',
    'Publicly advertise a value from 1-10. You may lie.',
    'Then you may buy one other player\'s treasure. You gain its true value minus the advertised price (limited to -3 / +3).',
    'Sellers earn half their advertised value for each buyer (max 6).',
  ],
  stages: [
    { id: 'claim', label: 'Advertise your treasure', durationSec: 30 },
    { id: 'buy', label: 'Choose a seller', durationSec: 25 },
  ],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: false,
  failureBehaviour: 'Absent sellers advertise their true value. Absent buyers buy nothing.',
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng('values');
    const secret: Record<PlayerId, { value: number }> = {};
    for (const p of ctx.players) secret[p] = { value: rng.int(1, 10) };
    return { public: {}, hidden: {}, secret };
  },
  onStageEnd(ctx, stageId) {
    if (stageId !== 'claim') return {};
    const claims: Record<PlayerId, number> = {};
    for (const p of ctx.players) claims[p] = ctx.subs.claim?.[p]?.value ?? ctx.setup.secret[p]?.value ?? 1;
    return { public: { claims } };
  },
  validate(ctx, stageId, playerId, payload) {
    if (!isObj(payload)) return 'Invalid submission.';
    if (stageId === 'claim') return isInt(payload.value, 1, 10) ? null : 'Advertise a value from 1 to 10.';
    if (payload.seller === null) return null;
    return isPlayerId(ctx, payload.seller) && payload.seller !== playerId ? null : 'Pick another player, or pass.';
  },
  defaultPayload(ctx, stageId, playerId) {
    if (stageId === 'claim') return { value: ctx.setup.secret[playerId]?.value ?? 1 };
    return null;
  },
  resolve(ctx) {
    const ledger = new Ledger();
    const fooled: Record<PlayerId, number> = {};
    const claims = (ctx.setup.public.claims ?? {}) as Record<PlayerId, number>;
    const sellerEarn: Record<PlayerId, number> = {};
    const purchases: Array<{ buyer: PlayerId; seller: PlayerId; gain: number }> = [];

    for (const buyer of ctx.players) {
      const seller = ctx.subs.buy?.[buyer]?.seller as PlayerId | null | undefined;
      if (!seller || claims[seller] === undefined) continue;
      const trueValue = ctx.setup.secret[seller]?.value ?? 1;
      const claim = claims[seller] as number;
      const gain = Math.max(-3, Math.min(3, trueValue - claim));
      ledger.add(buyer, gain, `Bought a treasure (true ${trueValue} vs advertised ${claim})`);
      purchases.push({ buyer, seller, gain });
      sellerEarn[seller] = Math.min(6, (sellerEarn[seller] ?? 0) + Math.ceil(claim / 2));
      if (claim > trueValue) fooled[seller] = (fooled[seller] ?? 0) + 1;
    }
    for (const [seller, pts] of Object.entries(sellerEarn)) ledger.add(seller, pts, 'Sold a treasure');

    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ fooled }),
      reveal: simpleReveal('The real values', ledger, {
        treasures: ctx.players.map((p) => ({ playerId: p, advertised: claims[p], trueValue: ctx.setup.secret[p]?.value })),
        purchases,
      }),
    };
  },
  botPayload(ctx, stageId, playerId, rng) {
    if (stageId === 'claim') return { value: rng.int(1, 10) };
    const others = ctx.players.filter((p) => p !== playerId);
    return { seller: rng.chance(0.7) && others.length ? rng.pick(others) : null };
  },
};

export const BLUFF_CHALLENGES: ChallengeDefinition[] = [fakeExpert, fakeDefinition, pokerFace, bazaar];
