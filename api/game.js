// server-src-game.ts
import { createClient } from "@supabase/supabase-js";

// src/types/index.ts
var ABILITY_IDS = ["BOMB", "SHIELD", "SPY", "SWAP"];
var CHALLENGE_CATEGORIES = ["BLUFF", "PREDICTION", "NEGOTIATION", "RISK", "VOTING", "STRATEGY"];
var EVENT_IDS = [
  "TAX_DAY",
  "DOUBLE_TROUBLE",
  "TRUST_ISSUES",
  "REVERSE_PSYCHOLOGY",
  "IDENTITY_CRISIS",
  "RICH_GET_RICHER",
  "SILENT_TREATMENT",
  "CHAOS_VOTE"
];
var OBJECTIVE_IDS = [
  "OPPORTUNIST",
  "TRAITOR",
  "SURVIVOR",
  "GHOST",
  "COLLECTOR",
  "MANIPULATOR",
  "GAMBLER",
  "ORACLE",
  "LIAR",
  "SABOTEUR"
];

// src/engine/randomization/rng.ts
function hashString(str2) {
  let h = 1779033703 ^ str2.length;
  for (let i = 0; i < str2.length; i++) {
    h = Math.imul(h ^ str2.charCodeAt(i), 3432918353);
    h = h << 13 | h >>> 19;
  }
  h = Math.imul(h ^ h >>> 16, 2246822507);
  h = Math.imul(h ^ h >>> 13, 3266489909);
  return (h ^ h >>> 16) >>> 0;
}
var Rng = class {
  state;
  constructor(seed) {
    this.state = typeof seed === "number" ? seed >>> 0 : hashString(seed);
  }
  /** mulberry32: float in [0, 1). */
  next() {
    this.state = this.state + 1831565813 >>> 0;
    let t = this.state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  /** Integer in [min, max] inclusive. */
  int(min, max) {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  chance(probability) {
    return this.next() < probability;
  }
  pick(items) {
    if (items.length === 0) throw new Error("Rng.pick: empty array");
    return items[this.int(0, items.length - 1)];
  }
  /** Fisher-Yates; returns a new array. */
  shuffle(items) {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  sample(items, count) {
    return this.shuffle(items).slice(0, count);
  }
  /** Weighted pick. Items with weight <= 0 are never chosen (unless all are). */
  weighted(items, weight) {
    if (items.length === 0) throw new Error("Rng.weighted: empty array");
    const weights = items.map((i) => Math.max(0, weight(i)));
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return this.pick(items);
    let roll = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      roll -= weights[i];
      if (roll < 0) return items[i];
    }
    return items[items.length - 1];
  }
};
function rngFor(seed, ...labels) {
  return new Rng(`${seed}|${labels.join("|")}`);
}
function generateSeed() {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// src/engine/challenges/helpers.ts
var isObj = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
var isInt = (x, min, max) => typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
var isPlayerId = (ctx, x) => typeof x === "string" && ctx.players.includes(x);
function cleanText(x, max = 60) {
  if (typeof x !== "string") return null;
  const t = x.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return t.length >= 1 && t.length <= max ? t : null;
}
var norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
var Ledger = class {
  lines = [];
  add(playerId, points, reason, coins = 0) {
    if (points === 0 && coins === 0) return;
    this.lines.push({ playerId, points, coins, reason });
  }
  points(playerId) {
    return this.lines.filter((l) => l.playerId === playerId).reduce((a, l) => a + l.points, 0);
  }
  /** Players with the highest strictly-positive point total. */
  winners(players) {
    let best = 0;
    for (const p of players) best = Math.max(best, this.points(p));
    if (best <= 0) return [];
    return players.filter((p) => this.points(p) === best);
  }
};
function groupPlayers(rng, players, oddMode) {
  const shuffled = rng.shuffle(players);
  const groups = [];
  let solo = null;
  let i = 0;
  while (i < shuffled.length) {
    const remaining = shuffled.length - i;
    if (remaining === 3 && oddMode === "triple") {
      groups.push(shuffled.slice(i, i + 3));
      i += 3;
    } else if (remaining === 1) {
      if (oddMode === "triple" && groups.length > 0) {
        groups[groups.length - 1].push(shuffled[i]);
      } else {
        solo = shuffled[i];
      }
      i += 1;
    } else {
      groups.push(shuffled.slice(i, i + 2));
      i += 2;
    }
  }
  return { groups, solo };
}
function tally(votes) {
  const counts = {};
  for (const [, target] of votes) {
    if (!target) continue;
    counts[target] = (counts[target] ?? 0) + 1;
  }
  return counts;
}
function topOf(counts) {
  let best = 0;
  for (const v of Object.values(counts)) best = Math.max(best, v);
  if (best <= 0) return [];
  return Object.keys(counts).filter((k) => counts[k] === best);
}
function emptyFacts(partial = {}) {
  return {
    betrayals: [],
    hostile: [],
    pacts: [],
    correctPredictions: {},
    votesReceived: {},
    votedOut: [],
    fooled: {},
    highRiskWins: [],
    highRiskLosses: [],
    riskWins: [],
    riskLosses: [],
    ...partial
  };
}
var simpleReveal = (headline, ledger, data, lines = []) => ({
  headline,
  lines: [
    ...lines,
    ...ledger.lines.map((l) => ({
      playerId: l.playerId,
      text: `${l.points >= 0 ? "+" : ""}${l.points} pts${l.coins ? `, ${l.coins > 0 ? "+" : ""}${l.coins} coins` : ""} \u2014 ${l.reason}`
    }))
  ],
  data
});
function canonical(x) {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (isObj(x)) {
    return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(",")}}`;
  }
  return JSON.stringify(x) ?? "null";
}
var ALL_ABILITIES = ["BOMB", "SHIELD", "SPY", "SWAP"];
var NO_SWAP = ["BOMB", "SHIELD", "SPY"];

// src/engine/challenges/bluff.ts
var TRIVIA = [
  { q: "What is a group of flamingos called?", a: "A flamboyance" },
  { q: "Which planet in our solar system has the longest day?", a: "Venus" },
  { q: "What is the national animal of Scotland?", a: "The unicorn" },
  { q: "Which country spans the most time zones, counting its overseas territories?", a: "France" },
  { q: "How many hearts does an octopus have?", a: "Three" },
  { q: "Which chemical element has the symbol W?", a: "Tungsten" },
  { q: "What is the smallest bone in the human body?", a: "The stapes" },
  { q: "Whose fingerprints are so similar to humans that they can confuse crime scenes?", a: "The koala" },
  { q: "What is the only mammal capable of true, sustained flight?", a: "The bat" },
  { q: "In what year did the Berlin Wall fall?", a: "1989" },
  { q: "What is the hardest natural substance on Earth?", a: "Diamond" },
  { q: "Which ocean is the deepest?", a: "The Pacific Ocean" }
];
var WORDS = [
  { q: 'What does "petrichor" mean?', a: "The smell of rain on dry earth" },
  { q: 'What does "defenestration" mean?', a: "Throwing someone out of a window" },
  { q: 'What does "limerence" mean?', a: "The state of being obsessively infatuated with someone" },
  { q: 'What does "pareidolia" mean?', a: "Seeing faces or patterns in random objects" },
  { q: 'What does "crepuscular" mean?', a: "Active at twilight" },
  { q: 'What does "susurrus" mean?', a: "A soft whispering or rustling sound" },
  { q: 'What does "sesquipedalian" mean?', a: "Given to using very long words" },
  { q: 'What does "ultracrepidarian" mean?', a: "Someone who gives opinions on things they know nothing about" },
  { q: 'What is a "phosphene"?', a: "The light you see when you rub your closed eyes" },
  { q: 'What is an "aglet"?', a: "The plastic tip on the end of a shoelace" },
  { q: 'What is a "mondegreen"?', a: "A misheard word or lyric" },
  { q: 'What is a "syzygy"?', a: "An alignment of three celestial bodies" }
];
function fakeAnswerChallenge(o) {
  return {
    id: o.id,
    name: o.name,
    description: o.description,
    category: "BLUFF",
    minPlayers: 2,
    maxPlayers: 10,
    instructions: o.instructions,
    stages: [
      { id: "write", label: "Write a convincing fake", durationSec: 45 },
      { id: "vote", label: "Spot the real one", durationSec: 30 }
    ],
    allowedAbilities: [...ALL_ABILITIES],
    suggestable: false,
    failureBehaviour: "No entry / no vote: absent players cannot fool anyone and cannot be fooled.",
    weight: 1,
    setup(ctx) {
      const item = ctx.rng("item").pick(o.bank);
      return { public: { prompt: item.q }, hidden: { truth: item.a }, secret: {} };
    },
    validate(ctx, stageId, playerId, payload) {
      if (!isObj(payload)) return "Invalid submission.";
      if (stageId === "write") return cleanText(payload.text, 60) === null ? "Write between 1 and 60 characters." : null;
      const options = ctx.setup.hidden.options ?? [];
      const opt = options.find((x) => x.id === payload.optionId);
      if (!opt) return "Pick one of the listed answers.";
      if (opt.authors.includes(playerId)) return "You can't vote for your own answer.";
      return null;
    },
    defaultPayload: () => null,
    onStageEnd(ctx, stageId) {
      if (stageId !== "write") return {};
      const options = [{ id: "", text: ctx.setup.hidden.truth, authors: [], isTruth: true }];
      for (const pid of ctx.players) {
        const text = cleanText(ctx.subs.write?.[pid]?.text, 60);
        if (!text) continue;
        const existing = options.find((x) => norm(x.text) === norm(text));
        if (existing) existing.authors.push(pid);
        else options.push({ id: "", text, authors: [pid], isTruth: false });
      }
      const shuffled = ctx.rng("options").shuffle(options).map((x, i) => ({ ...x, id: `o${i + 1}` }));
      return {
        hidden: { options: shuffled },
        public: { options: shuffled.map(({ id, text }) => ({ id, text })) }
      };
    },
    resolve(ctx) {
      const options = ctx.setup.hidden.options ?? [];
      const ledger = new Ledger();
      const fooled = {};
      const votesByOption = {};
      const truthOpt = options.find((x) => x.isTruth);
      for (const author of truthOpt?.authors ?? []) ledger.add(author, o.correctPts, "Knew the real answer");
      for (const voter of ctx.players) {
        const sub = ctx.subs.vote?.[voter];
        const opt = sub ? options.find((x) => x.id === sub.optionId) : void 0;
        if (!opt) continue;
        (votesByOption[opt.id] ??= []).push(voter);
        if (opt.isTruth) ledger.add(voter, o.correctPts, "Spotted the real answer");
        else
          for (const author of opt.authors) {
            ledger.add(author, o.foolPts, "Fooled a player");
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
          options: options.map((x) => ({ id: x.id, text: x.text, authors: x.authors, isTruth: x.isTruth, votes: votesByOption[x.id] ?? [] }))
        })
      };
    },
    botPayload(ctx, stageId, _playerId, rng) {
      if (stageId === "write") return { text: rng.pick(["Seven", "A tiny llama", "The moon", "Nobody knows", "Banana", "Switzerland", "Left-handed people"]) };
      const options = (ctx.setup.hidden.options ?? []).filter((x) => !x.authors.includes(_playerId));
      return options.length ? { optionId: rng.pick(options).id } : { optionId: "none" };
    }
  };
}
var fakeExpert = fakeAnswerChallenge({
  id: "fake-expert",
  name: "The Fake Expert",
  description: "Invent a believable answer. Then find the real one hiding among the fakes.",
  bank: TRIVIA,
  correctPts: 3,
  foolPts: 2,
  instructions: [
    "Everyone sees the same trivia question.",
    "Write a fake answer that sounds real.",
    "Then vote for the answer you think is genuine (not your own).",
    "Spotting the truth earns points. Every player you fool earns you points."
  ]
});
var fakeDefinition = fakeAnswerChallenge({
  id: "fake-definition",
  name: "Fake Definition",
  description: "A strange word. A pile of lies. One real definition.",
  bank: WORDS,
  correctPts: 2,
  foolPts: 3,
  instructions: [
    "You will see an obscure word.",
    "Write a convincing fake definition.",
    "Vote for the real definition. Fooling players pays better than guessing here."
  ]
});
var pokerFace = {
  id: "poker-face",
  name: "Poker Face",
  description: "You were dealt a secret card. Say HIGH or LOW. Lie if you dare. Then call out the liars.",
  category: "BLUFF",
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    "Each player is secretly dealt a card from 1 to 10. HIGH means 6 or more.",
    "Publicly claim HIGH or LOW. You may lie.",
    "Then you may call out one other player you think lied.",
    "Catching a liar pays. Falsely accusing an honest player costs you. Uncalled liars profit."
  ],
  stages: [
    { id: "claim", label: "Make your claim", durationSec: 25 },
    { id: "call", label: "Call out a liar", durationSec: 25 }
  ],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: false,
  failureBehaviour: "Absent players claim truthfully and call nobody.",
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng("cards");
    const secret = {};
    for (const p of ctx.players) secret[p] = { card: rng.int(1, 10) };
    return { public: {}, hidden: {}, secret };
  },
  validate(ctx, stageId, playerId, payload) {
    if (!isObj(payload)) return "Invalid submission.";
    if (stageId === "claim") return payload.claim === "HIGH" || payload.claim === "LOW" ? null : "Claim HIGH or LOW.";
    if (payload.target === null) return null;
    if (!isPlayerId(ctx, payload.target) || payload.target === playerId) return "Pick another player, or pass.";
    return null;
  },
  defaultPayload(ctx, stageId, playerId) {
    if (stageId === "claim") return { claim: (ctx.setup.secret[playerId]?.card ?? 1) >= 6 ? "HIGH" : "LOW" };
    return null;
  },
  resolve(ctx) {
    const ledger = new Ledger();
    const hostile = [];
    const fooled = {};
    const cards = {};
    for (const p of ctx.players) {
      const card = ctx.setup.secret[p]?.card ?? 1;
      const claim = ctx.subs.claim?.[p]?.claim ?? (card >= 6 ? "HIGH" : "LOW");
      cards[p] = { card, claim, lied: (card >= 6 ? "HIGH" : "LOW") !== claim, calledBy: [] };
    }
    for (const caller of ctx.players) {
      const target = ctx.subs.call?.[caller]?.target;
      if (target && cards[target]) {
        cards[target].calledBy.push(caller);
        hostile.push({ actor: caller, target });
      }
    }
    for (const p of ctx.players) {
      const c = cards[p];
      if (c.calledBy.length > 0) {
        if (c.lied) {
          ledger.add(p, -3, "Caught lying");
          for (const caller of c.calledBy) ledger.add(caller, 2, "Caught a liar");
        } else {
          ledger.add(p, Math.min(3, c.calledBy.length), "Wrongly accused while honest");
          for (const caller of c.calledBy) ledger.add(caller, -2, "Accused an honest player");
        }
      } else if (c.lied) {
        ledger.add(p, 3, "Lied and got away with it");
        fooled[p] = ctx.players.length - 1;
      } else {
        ledger.add(p, 1, "Honest and unchallenged");
      }
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ hostile, fooled }),
      reveal: simpleReveal("Cards on the table", ledger, { cards })
    };
  },
  botPayload(ctx, stageId, playerId, rng) {
    if (stageId === "claim") return { claim: rng.chance(0.6) ? ctx.setup.secret[playerId]?.card >= 6 ? "HIGH" : "LOW" : rng.pick(["HIGH", "LOW"]) };
    const others = ctx.players.filter((p) => p !== playerId);
    return { target: rng.chance(0.5) && others.length ? rng.pick(others) : null };
  }
};
var bazaar = {
  id: "the-bazaar",
  name: "The Bazaar",
  description: "Everyone holds a treasure of secret value. Advertise it honestly... or not.",
  category: "BLUFF",
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    "You secretly hold a treasure worth 1-10.",
    "Publicly advertise a value from 1-10. You may lie.",
    "Then you may buy one other player's treasure. You gain its true value minus the advertised price (limited to -3 / +3).",
    "Sellers earn half their advertised value for each buyer (max 6)."
  ],
  stages: [
    { id: "claim", label: "Advertise your treasure", durationSec: 30 },
    { id: "buy", label: "Choose a seller", durationSec: 25 }
  ],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: false,
  failureBehaviour: "Absent sellers advertise their true value. Absent buyers buy nothing.",
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng("values");
    const secret = {};
    for (const p of ctx.players) secret[p] = { value: rng.int(1, 10) };
    return { public: {}, hidden: {}, secret };
  },
  onStageEnd(ctx, stageId) {
    if (stageId !== "claim") return {};
    const claims = {};
    for (const p of ctx.players) claims[p] = ctx.subs.claim?.[p]?.value ?? ctx.setup.secret[p]?.value ?? 1;
    return { public: { claims } };
  },
  validate(ctx, stageId, playerId, payload) {
    if (!isObj(payload)) return "Invalid submission.";
    if (stageId === "claim") return isInt(payload.value, 1, 10) ? null : "Advertise a value from 1 to 10.";
    if (payload.seller === null) return null;
    return isPlayerId(ctx, payload.seller) && payload.seller !== playerId ? null : "Pick another player, or pass.";
  },
  defaultPayload(ctx, stageId, playerId) {
    if (stageId === "claim") return { value: ctx.setup.secret[playerId]?.value ?? 1 };
    return null;
  },
  resolve(ctx) {
    const ledger = new Ledger();
    const fooled = {};
    const claims = ctx.setup.public.claims ?? {};
    const sellerEarn = {};
    const purchases = [];
    for (const buyer of ctx.players) {
      const seller = ctx.subs.buy?.[buyer]?.seller;
      if (!seller || claims[seller] === void 0) continue;
      const trueValue = ctx.setup.secret[seller]?.value ?? 1;
      const claim = claims[seller];
      const gain = Math.max(-3, Math.min(3, trueValue - claim));
      ledger.add(buyer, gain, `Bought a treasure (true ${trueValue} vs advertised ${claim})`);
      purchases.push({ buyer, seller, gain });
      sellerEarn[seller] = Math.min(6, (sellerEarn[seller] ?? 0) + Math.ceil(claim / 2));
      if (claim > trueValue) fooled[seller] = (fooled[seller] ?? 0) + 1;
    }
    for (const [seller, pts] of Object.entries(sellerEarn)) ledger.add(seller, pts, "Sold a treasure");
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ fooled }),
      reveal: simpleReveal("The real values", ledger, {
        treasures: ctx.players.map((p) => ({ playerId: p, advertised: claims[p], trueValue: ctx.setup.secret[p]?.value })),
        purchases
      })
    };
  },
  botPayload(ctx, stageId, playerId, rng) {
    if (stageId === "claim") return { value: rng.int(1, 10) };
    const others = ctx.players.filter((p) => p !== playerId);
    return { seller: rng.chance(0.7) && others.length ? rng.pick(others) : null };
  }
};
var BLUFF_CHALLENGES = [fakeExpert, fakeDefinition, pokerFace, bazaar];

// src/engine/challenges/negotiation.ts
var POT = 6;
var theDeal = {
  id: "the-deal",
  name: "The Deal",
  description: "Split a pot of 6 points. Propose fairly... or lowball and pray.",
  category: "NEGOTIATION",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "You are paired up. One player proposes how many of the 6 points to give the other.",
    "The other then accepts or rejects.",
    "Accepted: the pot is split as proposed. Rejected: both get nothing.",
    "An odd player out gets a bye (+1)."
  ],
  stages: [
    { id: "propose", label: "Make an offer", durationSec: 30, actors: (ctx) => ctx.setup.public.groups.map((g) => g[0]) },
    { id: "respond", label: "Accept or reject", durationSec: 25, actors: (ctx) => ctx.setup.public.groups.map((g) => g[1]) }
  ],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: false,
  failureBehaviour: "A missing proposer offers a fair 3. A missing responder accepts any offer of 2 or more.",
  weight: 1,
  setup(ctx) {
    const { groups, solo } = groupPlayers(ctx.rng("groups"), ctx.players, "solo");
    return { public: { pot: POT, groups, solo }, hidden: {}, secret: {} };
  },
  validate(_ctx, stageId, _pid, payload) {
    if (!isObj(payload)) return "Invalid submission.";
    if (stageId === "propose") return isInt(payload.offer, 0, POT) ? null : `Offer a whole number from 0 to ${POT}.`;
    return typeof payload.accept === "boolean" ? null : "Accept or reject.";
  },
  defaultPayload(ctx, stageId, playerId) {
    if (stageId === "propose") return { offer: 3 };
    const offer = ctx.setup.public.offers?.[playerId]?.offer ?? 0;
    return { accept: offer >= 2 };
  },
  onStageEnd(ctx, stageId) {
    if (stageId !== "propose") return {};
    const offers = {};
    for (const g of ctx.setup.public.groups) {
      const [proposer, responder] = g;
      offers[responder] = { proposer, offer: ctx.subs.propose?.[proposer]?.offer ?? 3 };
    }
    return { public: { offers } };
  },
  resolve(ctx) {
    const ledger = new Ledger();
    const deals = [];
    for (const [responder, o] of Object.entries(ctx.setup.public.offers ?? {})) {
      const accepted = ctx.subs.respond?.[responder]?.accept === true;
      deals.push({ proposer: o.proposer, responder, offer: o.offer, accepted });
      if (accepted) {
        ledger.add(o.proposer, POT - o.offer, "Deal accepted");
        ledger.add(responder, o.offer, "Deal accepted");
      }
    }
    if (ctx.setup.public.solo) ledger.add(ctx.setup.public.solo, 1, "Bye round");
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal("Deals struck (and broken)", ledger, { deals, solo: ctx.setup.public.solo })
    };
  },
  botPayload(ctx, stageId, playerId, rng) {
    if (stageId === "propose") return { offer: rng.int(1, 5) };
    return { accept: (ctx.setup.public.offers?.[playerId]?.offer ?? 0) >= rng.int(1, 3) };
  }
};
var thePact = {
  id: "the-pact",
  name: "The Pact",
  description: "Name a partner. If they name you back, you have a pact. Honour it or stab them.",
  category: "NEGOTIATION",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Secretly name one partner and decide whether you will HONOUR or BREAK a pact with them.",
    "If you name each other, you have a pact. Both honour: +3 each. One breaks: they take +5, the honest one loses 2. Both break: nothing.",
    "No pact? Naming no one earns a safe +1. Naming someone who did not name you earns 0."
  ],
  stages: [{ id: "main", label: "Name your partner", durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players name nobody and earn nothing.",
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload) || typeof payload.honor !== "boolean") return "Choose honour or break.";
    if (payload.partner === null) return null;
    return isPlayerId(ctx, payload.partner) && payload.partner !== playerId ? null : "Pick another player, or nobody.";
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const choice = (p) => ctx.subs.main?.[p];
    const paired = /* @__PURE__ */ new Set();
    const pacts = [];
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
        ledger.add(a, 3, "Pact honoured");
        ledger.add(b, 3, "Pact honoured");
      } else if (!ca.honor && !cb.honor) {
        facts.hostile.push({ actor: a, target: b }, { actor: b, target: a });
      } else {
        const [betrayer, victim] = ca.honor ? [b, a] : [a, b];
        ledger.add(betrayer, 5, "Betrayed a pact partner");
        ledger.add(victim, -2, "Betrayed by a pact partner");
        facts.betrayals.push({ betrayer, victim });
        facts.hostile.push({ actor: betrayer, target: victim });
      }
    }
    for (const p of ctx.players) {
      const c = choice(p);
      if (c && !c.partner) ledger.add(p, 1, "Played it safe");
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts,
      reveal: simpleReveal("Pacts and betrayals", ledger, {
        pacts,
        choices: Object.fromEntries(ctx.players.map((p) => [p, choice(p) ?? null]))
      })
    };
  },
  botPayload(ctx, _s, playerId, rng) {
    const others = ctx.players.filter((p) => p !== playerId);
    return { partner: rng.chance(0.75) && others.length ? rng.pick(others) : null, honor: rng.chance(0.6) };
  }
};
var splitThePot = {
  id: "split-the-pot",
  name: "Split the Pot",
  description: "Claim your share of a shared pot. If the table gets greedy, nobody eats.",
  category: "NEGOTIATION",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "A shared pot is available (the size is shown).",
    "Everyone secretly claims 0-8 points.",
    "If total claims fit in the pot, everyone gets their claim. If not, everyone gets nothing and the greediest claimers lose 2."
  ],
  stages: [{ id: "main", label: "Claim your share", durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players claim a modest 3.",
  weight: 1,
  setup: (ctx) => ({ public: { pot: 3 * ctx.players.length + 2 }, hidden: {}, secret: {} }),
  validate: (_c, _s, _p, payload) => isObj(payload) && isInt(payload.claim, 0, 8) ? null : "Claim a whole number from 0 to 8.",
  defaultPayload: () => ({ claim: 3 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const pot = ctx.setup.public.pot;
    const claims = Object.fromEntries(ctx.players.map((p) => [p, ctx.subs.main?.[p]?.claim ?? 0]));
    const total = Object.values(claims).reduce((a, b) => a + b, 0);
    if (total <= pot) {
      for (const p of ctx.players) ledger.add(p, claims[p], "Claim honoured");
    } else {
      const max = Math.max(...Object.values(claims));
      for (const p of ctx.players) if (claims[p] === max && max > 0) ledger.add(p, -2, "Too greedy: the pot collapsed");
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal(total <= pot ? "The pot held!" : "The pot collapsed!", ledger, { pot, total, claims })
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ claim: rng.int(1, 6) })
};
var giftEconomy = {
  id: "gift-economy",
  name: "Gift Economy",
  description: "Spend a coin to gift someone points. Mutual gifts earn a bonus. Trust the table... or hoard.",
  category: "NEGOTIATION",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "You may give one coin to one other player.",
    "Each gift received is worth +2 points to the receiver.",
    "If two players gift each other, both get a +1 bonus.",
    "Gifts cost you a coin, so only the generous (and well-connected) profit."
  ],
  stages: [{ id: "main", label: "Choose a gift", durationSec: 35 }],
  // Coin-based challenge: SWAP would bypass its coin rules.
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: "Absent players give nothing.",
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload)) return "Invalid submission.";
    if (payload.to === null) return null;
    if (!isPlayerId(ctx, payload.to) || payload.to === playerId) return "Pick another player, or give nothing.";
    return (ctx.coins[playerId] ?? 0) >= 1 ? null : "You need at least one coin to give a gift.";
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const gifts = {};
    for (const p of ctx.players) {
      const to = ctx.subs.main?.[p]?.to;
      if (to && (ctx.coins[p] ?? 0) >= 1) gifts[p] = to;
    }
    for (const [from, to] of Object.entries(gifts)) {
      ledger.add(from, 0, "Gave a gift", -1);
      ledger.add(to, 2, "Received a gift");
      if (gifts[to] === from) ledger.add(from, 1, "Mutual gift bonus");
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal("Who gave to whom", ledger, { gifts })
    };
  },
  botPayload(ctx, _s, playerId, rng) {
    const others = ctx.players.filter((p) => p !== playerId);
    return { to: rng.chance(0.6) && others.length && (ctx.coins[playerId] ?? 0) >= 1 ? rng.pick(others) : null };
  }
};
var NEGOTIATION_CHALLENGES = [theDeal, thePact, splitThePot, giftEconomy];

// src/engine/challenges/prediction.ts
var PROMPTS = [
  { prompt: "Pick a pizza topping", options: ["Pepperoni", "Mushroom", "Pineapple", "Olives"] },
  { prompt: "Pick a superpower", options: ["Flight", "Invisibility", "Time travel", "Mind reading"] },
  { prompt: "Pick a holiday", options: ["Beach", "Mountains", "City break", "Road trip"] },
  { prompt: "Pick a pet", options: ["Dog", "Cat", "Parrot", "Goldfish"] },
  { prompt: "Pick a movie night", options: ["Comedy", "Horror", "Sci-fi", "Romance"] },
  { prompt: "Pick a breakfast", options: ["Pancakes", "Eggs", "Cereal", "Fruit"] },
  { prompt: "Pick a season", options: ["Spring", "Summer", "Autumn", "Winter"] },
  { prompt: "Pick a game night staple", options: ["Cards", "Board game", "Video game", "Charades"] }
];
var WORD_BANK = ["Ocean", "Fire", "Moon", "Tiger", "Pizza", "Guitar", "Castle", "Rocket", "Forest", "Diamond", "Bridge", "Storm"];
var readYourFriends = {
  id: "read-your-friends",
  name: "Read Your Friends",
  description: "Pick an option, then predict what one specific friend will pick.",
  category: "PREDICTION",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Everyone picks their own favourite option.",
    "You are secretly assigned one friend. Predict their pick.",
    "Right prediction: +3. If someone mispredicts you, you earn +1 for being unreadable."
  ],
  stages: [{ id: "main", label: "Pick & predict", durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players neither score nor can be scored on.",
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng("setup");
    const item = rng.pick(PROMPTS);
    const order = rng.shuffle(ctx.players);
    const secret = {};
    order.forEach((p, i) => {
      secret[p] = { target: order[(i + 1) % order.length] };
    });
    return { public: { prompt: item.prompt, options: item.options }, hidden: {}, secret };
  },
  validate(_ctx, _stage, _pid, payload) {
    return isObj(payload) && isInt(payload.choice, 0, 3) && isInt(payload.prediction, 0, 3) ? null : "Pick an option and a prediction.";
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const correct = {};
    const outcomes = [];
    for (const p of ctx.players) {
      const mine = ctx.subs.main?.[p];
      const target = ctx.setup.secret[p]?.target;
      const theirs = ctx.subs.main?.[target];
      if (!mine || !theirs) continue;
      const ok = mine.prediction === theirs.choice;
      outcomes.push({ predictor: p, target, predicted: mine.prediction, actual: theirs.choice, correct: ok });
      if (ok) {
        ledger.add(p, 3, `Read ${"their friend"} correctly`);
        correct[p] = 1;
      } else ledger.add(target, 1, "Unpredictable");
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal("Who read whom?", ledger, {
        prompt: ctx.setup.public.prompt,
        options: ctx.setup.public.options,
        choices: Object.fromEntries(ctx.players.map((p) => [p, ctx.subs.main?.[p]?.choice ?? null])),
        outcomes
      })
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ choice: rng.int(0, 3), prediction: rng.int(0, 3) })
};
var majorityRules = {
  id: "majority-rules",
  name: "Majority Rules",
  description: "Pick an option, and guess what the whole room will pick most.",
  category: "PREDICTION",
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    "Pick the option you prefer.",
    "Also guess which option will be the most popular overall.",
    "Being in the majority: +2. A correct guess: +3. Ties count for every tied option."
  ],
  stages: [{ id: "main", label: "Pick & guess", durationSec: 35 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players are ignored in the count and earn nothing.",
  weight: 1,
  setup(ctx) {
    const item = ctx.rng("setup").pick(PROMPTS);
    return { public: { prompt: item.prompt, options: item.options }, hidden: {}, secret: {} };
  },
  validate(_ctx, _stage, _pid, payload) {
    return isObj(payload) && isInt(payload.choice, 0, 3) && isInt(payload.guess, 0, 3) ? null : "Pick an option and a guess.";
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const counts = {};
    for (const p of ctx.players) {
      const sub = ctx.subs.main?.[p];
      if (sub) counts[String(sub.choice)] = (counts[String(sub.choice)] ?? 0) + 1;
    }
    const majority = topOf(counts).map(Number);
    const correct = {};
    for (const p of ctx.players) {
      const sub = ctx.subs.main?.[p];
      if (!sub) continue;
      if (majority.includes(sub.choice)) ledger.add(p, 2, "Picked with the majority");
      if (majority.includes(sub.guess)) {
        ledger.add(p, 3, "Guessed the majority");
        correct[p] = 1;
      }
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal("The room has spoken", ledger, { prompt: ctx.setup.public.prompt, options: ctx.setup.public.options, counts, majority })
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ choice: rng.int(0, 3), guess: rng.int(0, 3) })
};
var coinOracle = {
  id: "coin-oracle",
  name: "Coin Oracle",
  description: "The server flips a pile of coins in secret. How many landed heads?",
  category: "PREDICTION",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "A number of coins are flipped in secret.",
    "Guess how many landed heads.",
    "Closest guess wins +4 (exact: +6). Within one counts as a successful prediction."
  ],
  stages: [{ id: "main", label: "Guess the heads", durationSec: 25 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players do not guess.",
  weight: 1,
  setup(ctx) {
    const count = Math.min(20, Math.max(8, ctx.players.length * 3));
    const rng = ctx.rng("flips");
    const flips = Array.from({ length: count }, () => rng.chance(0.5) ? 1 : 0);
    return { public: { coins: count }, hidden: { flips, heads: flips.reduce((a, b) => a + b, 0) }, secret: {} };
  },
  validate(ctx, _s, _p, payload) {
    return isObj(payload) && isInt(payload.heads, 0, ctx.setup.public.coins) ? null : "Guess a whole number of heads.";
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const heads = ctx.setup.hidden.heads;
    const guesses = ctx.players.filter((p) => ctx.subs.main?.[p]).map((p) => ({ p, d: Math.abs(ctx.subs.main[p].heads - heads) }));
    const best = guesses.length ? Math.min(...guesses.map((g) => g.d)) : null;
    const correct = {};
    for (const g of guesses) {
      if (g.d <= 1) correct[g.p] = 1;
      if (g.d === best) ledger.add(g.p, g.d === 0 ? 6 : 4, g.d === 0 ? "Exact guess" : "Closest guess");
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal(`${heads} of ${ctx.setup.public.coins} coins landed heads`, ledger, {
        flips: ctx.setup.hidden.flips,
        heads,
        guesses: Object.fromEntries(guesses.map((g) => [g.p, ctx.subs.main[g.p].heads]))
      })
    };
  },
  botPayload(ctx, _s, _p, rng) {
    const n = ctx.setup.public.coins;
    return { heads: rng.int(Math.floor(n * 0.3), Math.ceil(n * 0.7)) };
  }
};
var mindMeld = {
  id: "mind-meld",
  name: "Mind Meld",
  description: "Think like your partner. Pick the same word without saying a thing.",
  category: "PREDICTION",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "You are paired with another player (a trio if the count is odd).",
    "Everyone sees six words. Pick the one your partner will pick.",
    "Match your partner: +4 each. In a trio, all three matching earns +4; exactly two matching earns +2 for those two."
  ],
  stages: [{ id: "main", label: "Pick a word", durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players do not pick; their group cannot match.",
  weight: 1,
  setup(ctx) {
    const rng = ctx.rng("setup");
    const words = rng.sample(WORD_BANK, 6);
    const { groups } = groupPlayers(ctx.rng("groups"), ctx.players, "triple");
    return { public: { words, groups }, hidden: {}, secret: {} };
  },
  validate: (_c, _s, _p, payload) => isObj(payload) && isInt(payload.pick, 0, 5) ? null : "Pick one of the six words.",
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const correct = {};
    const groups = ctx.setup.public.groups;
    for (const g of groups) {
      const picks = g.map((p) => ({ p, pick: ctx.subs.main?.[p]?.pick })).filter((x) => x.pick !== void 0);
      const byWord = {};
      for (const x of picks) (byWord[x.pick] ??= []).push(x.p);
      for (const members of Object.values(byWord)) {
        if (g.length === 2 && members.length === 2) members.forEach((p) => (ledger.add(p, 4, "Mind meld!"), correct[p] = 1));
        else if (g.length === 3 && members.length === 3) members.forEach((p) => (ledger.add(p, 4, "Perfect trio"), correct[p] = 1));
        else if (g.length === 3 && members.length === 2) members.forEach((p) => (ledger.add(p, 2, "Two of three"), correct[p] = 1));
      }
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ correctPredictions: correct }),
      reveal: simpleReveal("Did you think alike?", ledger, {
        words: ctx.setup.public.words,
        groups: groups.map((g) => g.map((p) => ({ playerId: p, pick: ctx.subs.main?.[p]?.pick ?? null })))
      })
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ pick: rng.int(0, 5) })
};
var PREDICTION_CHALLENGES = [readYourFriends, majorityRules, coinOracle, mindMeld];

// src/engine/challenges/risk.ts
var doubleOrNothing = {
  id: "double-or-nothing",
  name: "Double or Nothing",
  description: "Wager coins on a coin flip. Win and double down. Lose and weep.",
  category: "RISK",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Wager 0 to 3 of your coins (you cannot wager more than you have).",
    "The server flips a coin for each wager.",
    "Win: +2 points per coin wagered and you keep your coins plus the same amount. Lose: lose the coins and 1 point per coin.",
    "A wager of 3 is a high-risk bet."
  ],
  stages: [{ id: "main", label: "Place your wager", durationSec: 25 }],
  // Wagering depends on current coins, so SWAP is locked.
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: "Absent players wager nothing.",
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload) || !isInt(payload.wager, 0, 3)) return "Wager a whole number from 0 to 3.";
    return payload.wager <= (ctx.coins[playerId] ?? 0) ? null : "You cannot wager more coins than you have.";
  },
  defaultPayload: () => ({ wager: 0 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const flips = [];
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
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts, reveal: simpleReveal("The flips", ledger, { flips }) };
  },
  botPayload: (ctx, _s, p, rng) => ({ wager: rng.int(0, Math.min(3, ctx.coins[p] ?? 0)) })
};
var TIERS = {
  SAFE: { chance: 1, win: 1, lose: 0 },
  MEDIUM: { chance: 0.6, win: 3, lose: -1 },
  HIGH: { chance: 0.3, win: 6, lose: -2 }
};
var highStakes = {
  id: "high-stakes",
  name: "High Stakes",
  description: "Play it safe, take a medium risk, or go for glory.",
  category: "RISK",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: ["SAFE: guaranteed +1.", "MEDIUM: 60% chance of +3, otherwise -1.", "HIGH: 30% chance of +6, otherwise -2."],
  stages: [{ id: "main", label: "Choose your risk", durationSec: 20 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players take the SAFE option.",
  weight: 1,
  validate: (_c, _s, _p, payload) => isObj(payload) && typeof payload.tier === "string" && payload.tier in TIERS ? null : "Choose SAFE, MEDIUM or HIGH.",
  defaultPayload: () => ({ tier: "SAFE" }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const rolls = [];
    for (const p of ctx.players) {
      const tier = ctx.subs.main?.[p]?.tier ?? "SAFE";
      const t = TIERS[tier];
      if (tier === "SAFE") {
        ledger.add(p, t.win, "Played it safe");
        rolls.push({ playerId: p, tier, won: null });
        continue;
      }
      const won = ctx.rng(`roll:${p}`).chance(t.chance);
      rolls.push({ playerId: p, tier, won });
      ledger.add(p, won ? t.win : t.lose, `${tier} risk ${won ? "paid off" : "backfired"}`);
      (won ? facts.riskWins : facts.riskLosses).push(p);
      if (tier === "HIGH") (won ? facts.highRiskWins : facts.highRiskLosses).push(p);
    }
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts, reveal: simpleReveal("Fortune decides", ledger, { rolls }) };
  },
  botPayload: (_c, _s, _p, rng) => ({ tier: rng.pick(["SAFE", "MEDIUM", "HIGH"]) })
};
var theVault = {
  id: "the-vault",
  name: "The Vault",
  description: "Open the vault alone and get rich. Crowd it and trip the alarm.",
  category: "RISK",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Secretly choose OPEN or PASS. Passing always earns +1.",
    "Exactly one opener: +6 jackpot.",
    "Two openers: +1 each. Three or more: the alarm trips and each opener loses 2."
  ],
  stages: [{ id: "main", label: "Open or pass", durationSec: 25 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players PASS.",
  weight: 1,
  validate: (_c, _s, _p, payload) => isObj(payload) && typeof payload.open === "boolean" ? null : "Choose OPEN or PASS.",
  defaultPayload: () => ({ open: false }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const openers = ctx.players.filter((p) => ctx.subs.main?.[p]?.open === true);
    for (const p of ctx.players) {
      if (!openers.includes(p)) ledger.add(p, 1, "Passed safely");
      else if (openers.length === 1) {
        ledger.add(p, 6, "Cracked the vault alone");
        facts.riskWins.push(p);
        facts.highRiskWins.push(p);
      } else if (openers.length === 2) ledger.add(p, 1, "Shared the loot");
      else {
        ledger.add(p, -2, "The alarm tripped");
        facts.riskLosses.push(p);
        facts.highRiskLosses.push(p);
      }
    }
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts, reveal: simpleReveal(`${openers.length} opened the vault`, ledger, { openers }) };
  },
  botPayload: (_c, _s, _p, rng) => ({ open: rng.chance(0.3) })
};
var LOTTERY_CAP = 8;
var theLottery = {
  id: "the-lottery",
  name: "The Lottery",
  description: "Buy tickets with your coins. One draw. One winner.",
  category: "RISK",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Buy 0 to 3 tickets, each costing one coin.",
    "One ticket is drawn at random. The winner takes 2 points per ticket sold (max 8).",
    "More tickets = better odds, but every ticket is a coin you will not get back."
  ],
  stages: [{ id: "main", label: "Buy tickets", durationSec: 25 }],
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: "Absent players buy no tickets.",
  weight: 1,
  validate(ctx, _s, playerId, payload) {
    if (!isObj(payload) || !isInt(payload.tickets, 0, 3)) return "Buy 0 to 3 tickets.";
    return payload.tickets <= (ctx.coins[playerId] ?? 0) ? null : "You cannot buy more tickets than you have coins.";
  },
  defaultPayload: () => ({ tickets: 0 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const tickets = {};
    for (const p of ctx.players) {
      const t = Math.min(ctx.subs.main?.[p]?.tickets ?? 0, ctx.coins[p] ?? 0);
      if (t > 0) tickets[p] = t;
    }
    const holders = Object.keys(tickets);
    const total = holders.reduce((a, p) => a + tickets[p], 0);
    let winner = null;
    if (total > 0) {
      winner = ctx.rng("draw").weighted(holders, (p) => tickets[p]);
      for (const p of holders) ledger.add(p, 0, `Bought ${tickets[p]} ticket(s)`, -tickets[p]);
      ledger.add(winner, Math.min(LOTTERY_CAP, 2 * total), "Won the lottery");
      facts.riskWins.push(winner);
      for (const p of holders) if (p !== winner) facts.riskLosses.push(p);
    }
    return { deltas: ledger.lines, winners: winner ? [winner] : [], facts, reveal: simpleReveal(winner ? "We have a winner!" : "Nobody bought a ticket", ledger, { tickets, winner, total }) };
  },
  botPayload: (ctx, _s, p, rng) => ({ tickets: rng.int(0, Math.min(3, ctx.coins[p] ?? 0)) })
};
var RISK_CHALLENGES = [doubleOrNothing, highStakes, theVault, theLottery];

// src/engine/challenges/strategy.ts
var prisonersDilemma = {
  id: "prisoners-dilemma",
  name: "The Prisoner's Dilemma",
  description: "TRUST or BETRAY your partner. Both trust and you both profit. Betray a trusting partner and you profit more...",
  category: "STRATEGY",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "You are paired with another player. Secretly choose TRUST or BETRAY.",
    "Both TRUST: +3 each. You BETRAY a trusting partner: +5 for you, -2 for them. Both BETRAY: -1 each.",
    "An odd player out plays the House: TRUST earns +2, BETRAY earns +1."
  ],
  stages: [{ id: "main", label: "Trust or betray", durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players TRUST.",
  weight: 1,
  setup(ctx) {
    const { groups, solo } = groupPlayers(ctx.rng("pairs"), ctx.players, "solo");
    return { public: { groups, solo }, hidden: {}, secret: {} };
  },
  validate: (_c, _s, _p, payload) => isObj(payload) && (payload.choice === "TRUST" || payload.choice === "BETRAY") ? null : "Choose TRUST or BETRAY.",
  defaultPayload: () => ({ choice: "TRUST" }),
  resolve(ctx) {
    const ledger = new Ledger();
    const facts = emptyFacts();
    const choiceOf = (p) => ctx.subs.main?.[p]?.choice === "BETRAY" ? "BETRAY" : "TRUST";
    const pairs = [];
    for (const [a, b] of ctx.setup.public.groups) {
      const ca = choiceOf(a);
      const cb = choiceOf(b);
      pairs.push({ a, b, aChoice: ca, bChoice: cb });
      if (ca === "TRUST" && cb === "TRUST") {
        ledger.add(a, 3, "Mutual trust");
        ledger.add(b, 3, "Mutual trust");
      } else if (ca === "BETRAY" && cb === "BETRAY") {
        ledger.add(a, -1, "Mutual betrayal");
        ledger.add(b, -1, "Mutual betrayal");
        facts.hostile.push({ actor: a, target: b }, { actor: b, target: a });
      } else {
        const [betrayer, victim] = ca === "BETRAY" ? [a, b] : [b, a];
        ledger.add(betrayer, 5, "Betrayed a trusting partner");
        ledger.add(victim, -2, "Betrayed by their partner");
        facts.betrayals.push({ betrayer, victim });
        facts.hostile.push({ actor: betrayer, target: victim });
      }
    }
    const solo = ctx.setup.public.solo;
    if (solo) ledger.add(solo, choiceOf(solo) === "TRUST" ? 2 : 1, `Played the House (${choiceOf(solo)})`);
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts,
      reveal: simpleReveal("Trust issues, resolved", ledger, { pairs, solo, soloChoice: solo ? choiceOf(solo) : null })
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ choice: rng.chance(0.4) ? "BETRAY" : "TRUST" })
};
var stagHunt = {
  id: "stag-hunt",
  name: "Stag Hunt",
  description: "Hunt the stag together for glory, or grab a safe hare. Enough hunters are needed.",
  category: "STRATEGY",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Choose STAG or HARE secretly.",
    "HARE always earns +1.",
    "If at least 60% of the table hunts STAG, each stag hunter earns +4. Otherwise each stag hunter loses 1."
  ],
  stages: [{ id: "main", label: "Stag or hare", durationSec: 25 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players take the HARE.",
  weight: 1,
  setup: (ctx) => ({ public: { threshold: Math.ceil(ctx.players.length * 0.6) }, hidden: {}, secret: {} }),
  validate: (_c, _s, _p, payload) => isObj(payload) && (payload.hunt === "STAG" || payload.hunt === "HARE") ? null : "Choose STAG or HARE.",
  defaultPayload: () => ({ hunt: "HARE" }),
  resolve(ctx) {
    const ledger = new Ledger();
    const threshold = ctx.setup.public.threshold;
    const stags = ctx.players.filter((p) => ctx.subs.main?.[p]?.hunt === "STAG");
    const success = stags.length >= threshold;
    for (const p of ctx.players) {
      if (stags.includes(p)) ledger.add(p, success ? 4 : -1, success ? "The stag hunt succeeded" : "Hunted stag alone");
      else ledger.add(p, 1, "Took the hare");
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal(success ? "The stag is down!" : "The stag escaped", ledger, { stags, threshold, success })
    };
  },
  botPayload: (_c, _s, _p, rng) => ({ hunt: rng.chance(0.55) ? "STAG" : "HARE" })
};
var ZONE_PRIZES = [2, 3, 4];
var TROOPS = 6;
var resourceGrab = {
  id: "resource-grab",
  name: "Resource Grab",
  description: "Deploy 6 troops across three territories. Outnumber your rivals to claim them.",
  category: "STRATEGY",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Split up to 6 troops across territories A, B and C worth 2, 3 and 4 points.",
    "In each territory the player with the most troops wins its prize (ties split, rounded down)."
  ],
  stages: [{ id: "main", label: "Deploy troops", durationSec: 40 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players deploy 2/2/2.",
  weight: 1,
  validate(_c, _s, _p, payload) {
    if (!isObj(payload) || !Array.isArray(payload.alloc) || payload.alloc.length !== 3) return "Deploy troops to all three territories.";
    if (!payload.alloc.every((n) => isInt(n, 0, TROOPS))) return "Troop counts must be whole numbers.";
    return payload.alloc.reduce((a, b) => a + b, 0) <= TROOPS ? null : `You only have ${TROOPS} troops.`;
  },
  defaultPayload: () => ({ alloc: [2, 2, 2] }),
  resolve(ctx) {
    const ledger = new Ledger();
    const allocs = {};
    for (const p of ctx.players) allocs[p] = ctx.subs.main?.[p]?.alloc ?? [0, 0, 0];
    const zones = ZONE_PRIZES.map((prize, z) => {
      const max = Math.max(...ctx.players.map((p) => allocs[p][z]));
      const winners = max > 0 ? ctx.players.filter((p) => allocs[p][z] === max) : [];
      const share = winners.length ? Math.floor(prize / winners.length) : 0;
      winners.forEach((p) => ledger.add(p, share, `Won territory ${"ABC"[z]}`));
      return { zone: "ABC"[z], prize, winners, share };
    });
    return { deltas: ledger.lines, winners: ledger.winners(ctx.players), facts: emptyFacts(), reveal: simpleReveal("The battle map", ledger, { allocs, zones }) };
  },
  botPayload(_c, _s, _p, rng) {
    const alloc = [0, 0, 0];
    for (let i = 0; i < TROOPS; i++) alloc[rng.int(0, 2)]++;
    return { alloc };
  }
};
var sealedAuction = {
  id: "sealed-auction",
  name: "Sealed Auction",
  description: "Bid coins on a 6-point prize. The winner pays only the second-highest bid.",
  category: "STRATEGY",
  minPlayers: 2,
  maxPlayers: 10,
  instructions: [
    "Secretly bid 0 or more coins (up to what you hold).",
    "The highest bidder wins 6 points and pays the second-highest bid in coins (ties are broken at random).",
    "Everyone else keeps their coins."
  ],
  stages: [{ id: "main", label: "Place your bid", durationSec: 30 }],
  allowedAbilities: [...NO_SWAP],
  suggestable: true,
  failureBehaviour: "Absent players bid 0.",
  weight: 1,
  validate(ctx, _s, pid, payload) {
    const coins = ctx.coins[pid] ?? 0;
    return isObj(payload) && isInt(payload.bid, 0, coins) ? null : `Bid a whole number from 0 to ${coins}.`;
  },
  defaultPayload: () => ({ bid: 0 }),
  resolve(ctx) {
    const ledger = new Ledger();
    const bids = ctx.players.map((p) => ({ p, bid: Math.min(ctx.subs.main?.[p]?.bid ?? 0, ctx.coins[p] ?? 0) })).sort((a, b) => b.bid - a.bid);
    const top = bids.filter((b) => b.bid > 0 && b.bid === bids[0]?.bid);
    let winner = null;
    let price = 0;
    if (top.length > 0) {
      winner = ctx.rng("tiebreak").pick(top).p;
      price = bids.find((b) => b.p !== winner)?.bid ?? 0;
      ledger.add(winner, 6, "Won the auction", -price);
    }
    return {
      deltas: ledger.lines,
      winners: winner ? [winner] : [],
      facts: emptyFacts(),
      reveal: simpleReveal(winner ? "Sold!" : "No bids", ledger, { bids: Object.fromEntries(bids.map((b) => [b.p, b.bid])), winner, price })
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ bid: rng.int(0, ctx.coins[p] ?? 0) })
};
var STRATEGY_CHALLENGES = [prisonersDilemma, stagHunt, resourceGrab, sealedAuction];

// src/engine/challenges/voting.ts
var validTarget = (ctx, pid, t) => isPlayerId(ctx, t) && t !== pid;
var randomVote = (ctx, me, rng) => rng.pick(ctx.players.filter((p) => p !== me));
var commonEnemy = {
  id: "common-enemy",
  name: "The Common Enemy",
  description: "Nominate someone to take the fall. Majority wins. Hopefully it isn't you.",
  category: "VOTING",
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    "Secretly vote for one other player.",
    "The most-voted player loses 4 points (a tie: each tied player loses 2).",
    "Anyone who voted for the player who took the fall earns +2."
  ],
  stages: [{ id: "main", label: "Cast your vote", durationSec: 35 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players abstain.",
  weight: 1,
  validate: (ctx, _s, pid, payload) => isObj(payload) && validTarget(ctx, pid, payload.target) ? null : "Vote for another player.",
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const votes = ctx.players.map((p) => [p, ctx.subs.main?.[p]?.target]);
    const counts = tally(votes);
    const top = topOf(counts);
    for (const t of top) ledger.add(t, top.length === 1 ? -4 : -2, "Took the fall");
    for (const [voter, target] of votes) if (target && top.includes(target)) ledger.add(voter, 2, "Voted with the majority");
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({
        votesReceived: counts,
        votedOut: top,
        hostile: votes.filter((v) => !!v[1]).map(([actor, target]) => ({ actor, target }))
      }),
      reveal: simpleReveal(top.length ? "The table has chosen" : "Nobody voted", ledger, { votes: Object.fromEntries(votes), counts, top })
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ target: randomVote(ctx, p, rng) })
};
var mostTrusted = {
  id: "most-trusted",
  name: "Most Trusted",
  description: "Who deserves your trust? The table crowns one. (Or does it?)",
  category: "VOTING",
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    "Secretly vote for the player you trust most.",
    "The most-trusted player earns +3 (ties share it).",
    "You earn +1 if you voted for the winner."
  ],
  stages: [{ id: "main", label: "Cast your vote", durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players abstain.",
  weight: 1,
  validate: (ctx, _s, pid, payload) => isObj(payload) && validTarget(ctx, pid, payload.target) ? null : "Vote for another player.",
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const votes = ctx.players.map((p) => [p, ctx.subs.main?.[p]?.target]);
    const counts = tally(votes);
    const top = topOf(counts);
    for (const t of top) ledger.add(t, 3, "Most trusted");
    for (const [voter, target] of votes) if (target && top.includes(target)) ledger.add(voter, 1, "Backed the winner");
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts(),
      reveal: simpleReveal(top.length ? "The people's champion" : "Nobody voted", ledger, { votes: Object.fromEntries(votes), counts, top })
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ target: randomVote(ctx, p, rng) })
};
var exile = {
  id: "exile",
  name: "Exile the Leader",
  description: "The leader is in the dock. Does the table bring them down?",
  category: "VOTING",
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    "The current leader is revealed. Everyone else votes YES (exile) or NO (spare).",
    "More than half the table voting YES exiles the leader: -4 for them, +1 for each YES voter.",
    "Otherwise the leader is spared: +2 for them, -1 for each YES voter."
  ],
  stages: [{ id: "main", label: "Exile or spare", durationSec: 30 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players vote to spare.",
  weight: 1,
  setup(ctx) {
    const top = Math.max(...ctx.players.map((p) => ctx.scores[p] ?? 0));
    const leaders = ctx.players.filter((p) => (ctx.scores[p] ?? 0) === top);
    return { public: { leader: ctx.rng("leader").pick(leaders) }, hidden: {}, secret: {} };
  },
  validate(ctx, _s, pid, payload) {
    if (!isObj(payload) || typeof payload.exile !== "boolean") return "Vote YES or NO.";
    return payload.exile && pid === ctx.setup.public.leader ? "The leader cannot vote to exile themselves." : null;
  },
  defaultPayload: () => ({ exile: false }),
  resolve(ctx) {
    const ledger = new Ledger();
    const leader2 = ctx.setup.public.leader;
    const yes = ctx.players.filter((p) => p !== leader2 && ctx.subs.main?.[p]?.exile === true);
    const exiled = yes.length > ctx.players.length / 2;
    if (exiled) {
      ledger.add(leader2, -4, "Exiled by the table");
      yes.forEach((p) => ledger.add(p, 1, "Voted to exile"));
    } else {
      ledger.add(leader2, 2, "Spared by the table");
      yes.forEach((p) => ledger.add(p, -1, "Tried to exile and failed"));
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({
        votedOut: exiled ? [leader2] : [],
        votesReceived: yes.length ? { [leader2]: yes.length } : {},
        hostile: yes.map((actor) => ({ actor, target: leader2 }))
      }),
      reveal: simpleReveal(exiled ? `${yes.length} voted: the leader is exiled` : "The leader survives", ledger, { leader: leader2, yes, exiled })
    };
  },
  botPayload: (ctx, _s, p, rng) => ({ exile: p !== ctx.setup.public.leader && rng.chance(0.5) })
};
var spotlight = {
  id: "spotlight",
  name: "Spotlight",
  description: "Crown a hero and name a burden. Two votes. Maximum drama.",
  category: "VOTING",
  minPlayers: 3,
  maxPlayers: 10,
  instructions: [
    "Secretly vote for one player to REWARD and a different player to BURDEN.",
    "The most-rewarded player earns +3. The most-burdened player loses 2. Ties share."
  ],
  stages: [{ id: "main", label: "Reward & burden", durationSec: 35 }],
  allowedAbilities: [...ALL_ABILITIES],
  suggestable: true,
  failureBehaviour: "Absent players abstain.",
  weight: 1,
  validate(ctx, pid, _p, payload) {
    void pid;
    return isObj(payload) && isPlayerId(ctx, payload.reward) && isPlayerId(ctx, payload.burden) && payload.reward !== payload.burden ? null : "Pick two different players.";
  },
  defaultPayload: () => null,
  resolve(ctx) {
    const ledger = new Ledger();
    const rewards = tally(ctx.players.map((p) => [p, ctx.subs.main?.[p]?.reward]));
    const burdens = tally(ctx.players.map((p) => [p, ctx.subs.main?.[p]?.burden]));
    const topReward = topOf(rewards);
    const topBurden = topOf(burdens);
    topReward.forEach((p) => ledger.add(p, 3, "Crowned the hero"));
    topBurden.forEach((p) => ledger.add(p, -2, "Named the burden"));
    const hostile = [];
    for (const p of ctx.players) {
      const t = ctx.subs.main?.[p]?.burden;
      if (t) hostile.push({ actor: p, target: t });
    }
    return {
      deltas: ledger.lines,
      winners: ledger.winners(ctx.players),
      facts: emptyFacts({ votesReceived: burdens, votedOut: topBurden, hostile }),
      reveal: simpleReveal("Hero and burden", ledger, { rewards, burdens, topReward, topBurden })
    };
  },
  botPayload(ctx, _s, p, rng) {
    const [reward, burden] = rng.sample(ctx.players.filter((x) => x !== p), 2);
    return { reward, burden };
  }
};
var VOTING_CHALLENGES = [commonEnemy, mostTrusted, exile, spotlight];

// src/engine/challenges/registry.ts
var ALL_CHALLENGES = [
  ...BLUFF_CHALLENGES,
  ...PREDICTION_CHALLENGES,
  ...NEGOTIATION_CHALLENGES,
  ...RISK_CHALLENGES,
  ...VOTING_CHALLENGES,
  ...STRATEGY_CHALLENGES
];
var BY_ID = new Map(ALL_CHALLENGES.map((c) => [c.id, c]));
function getChallenge(id) {
  const c = BY_ID.get(id);
  if (!c) throw new Error(`Unknown challenge: ${id}`);
  return c;
}
function eligibleChallenges(playerCount) {
  return ALL_CHALLENGES.filter((c) => playerCount >= c.minPlayers && playerCount <= c.maxPlayers);
}
function selectChallenges(rng, playerCount, rounds, config) {
  const eligible = eligibleChallenges(playerCount);
  if (eligible.length < rounds) {
    throw new Error(`Only ${eligible.length} challenges available for ${playerCount} players; need ${rounds}`);
  }
  const weight = (c) => (config.challengeWeights[c.id] ?? 1) * c.weight;
  const categories = rng.shuffle(CHALLENGE_CATEGORIES.filter((cat) => eligible.some((c) => c.category === cat)));
  const chosen = [];
  for (let i = 0; i < rounds; i++) {
    const cat = categories[i % categories.length];
    let pool = eligible.filter((c) => c.category === cat && !chosen.includes(c));
    if (pool.length === 0) pool = eligible.filter((c) => !chosen.includes(c));
    chosen.push(rng.weighted(pool, weight));
  }
  return chosen.map((c) => c.id);
}
function selectModifiers(rng, rounds, config) {
  const out = [];
  let noAbilitiesUsed = false;
  for (let r = 1; r <= rounds; r++) {
    const mods = [];
    if (r === rounds && rounds > 1 && rng.chance(0.5)) {
      mods.push("HIGH_STAKES");
    } else if (r > 1 && rng.chance(config.modifierProbability)) {
      const options = ["SPEED_ROUND", "HIGH_STAKES"];
      if (!noAbilitiesUsed) options.push("NO_ABILITIES");
      const m = rng.pick(options);
      if (m === "NO_ABILITIES") noAbilitiesUsed = true;
      mods.push(m);
    }
    out.push(mods);
  }
  return out;
}
function buildSchedule(rng, challengeIds, modifiers) {
  void rng;
  return challengeIds.map((challengeId, i) => ({ round: i + 1, challengeId, modifiers: modifiers[i] ?? [], eventId: null }));
}

// src/engine/context.ts
function makeCtx(s, stageId) {
  const rt = s.runtime;
  const def = getChallenge(rt.challengeId);
  const scores = {};
  const coins = {};
  for (const id of s.playerOrder) {
    scores[id] = s.players[id].score;
    coins[id] = s.players[id].coins;
  }
  return {
    round: rt.round,
    stageId: stageId ?? def.stages[rt.stageIndex].id,
    players: rt.participants,
    scores,
    coins,
    setup: rt.setup,
    subs: rt.subs,
    rng: (label) => rngFor(s.seed, `r${rt.round}`, rt.challengeId, label),
    config: s.config
  };
}
function currentDef(s) {
  return getChallenge(s.runtime.challengeId);
}
function currentStage(s) {
  const rt = s.runtime;
  return currentDef(s).stages[rt.stageIndex];
}
function stageActors(s) {
  const stage = currentStage(s);
  return stage.actors ? stage.actors(makeCtx(s, stage.id)) : s.runtime.participants;
}

// src/engine/objectives/objectives.ts
var sum = (records, pick) => records.reduce((a, r) => a + pick(r), 0);
function reach(count, target, isFinal) {
  if (count >= target) return { status: "completed", progress: Math.min(count, target), target };
  return { status: isFinal ? "failed" : "in_progress", progress: count, target };
}
function avoid(violations, isFinal, hadChance) {
  if (violations > 0) return { status: "failed", progress: 0, target: 1 };
  if (isFinal && hadChance) return { status: "completed", progress: 1, target: 1 };
  return { status: "in_progress", progress: 0, target: 1 };
}
var categoriesOf = (schedule) => schedule.map((p) => getChallenge(p.challengeId).category);
var OBJECTIVES = {
  OPPORTUNIST: {
    id: "OPPORTUNIST",
    name: "The Opportunist",
    description: "Finish a round holding strictly more coins than everyone else.",
    difficulty: 2,
    tag: "greed",
    minPlayers: 2,
    isFeasible: () => true,
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.hasMostCoins ? 1 : 0), 1, isFinal)
  },
  TRAITOR: {
    id: "TRAITOR",
    name: "The Traitor",
    description: "Successfully betray an alliance: turn on an ally and finish the round with more points than them.",
    difficulty: 3,
    tag: "social",
    minPlayers: 2,
    isFeasible: () => true,
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.successfulAllianceBetrayals), 1, isFinal)
  },
  SURVIVOR: {
    id: "SURVIVOR",
    name: "The Survivor",
    description: "Never finish a round in last place on your own.",
    difficulty: 2,
    tag: "stealth",
    minPlayers: 3,
    isFeasible: (_s, n) => n >= 3,
    evaluate: ({ records, isFinal }) => avoid(sum(records, (r) => r.isLast ? 1 : 0), isFinal, records.length > 0)
  },
  GHOST: {
    id: "GHOST",
    name: "The Ghost",
    description: "Never be the player the table votes against.",
    difficulty: 2,
    tag: "stealth",
    minPlayers: 3,
    isFeasible: (s) => categoriesOf(s).includes("VOTING"),
    evaluate: ({ records, isFinal }) => avoid(sum(records, (r) => r.votedOut ? 1 : 0), isFinal, true)
  },
  COLLECTOR: {
    id: "COLLECTOR",
    name: "The Collector",
    description: "Win challenges to collect trophies. Gather three.",
    difficulty: 3,
    tag: "greed",
    minPlayers: 2,
    isFeasible: () => true,
    evaluate: ({ records, isFinal, config }) => reach(sum(records, (r) => r.wonChallenge ? 1 : 0), config.collectorTarget, isFinal)
  },
  MANIPULATOR: {
    id: "MANIPULATOR",
    name: "The Manipulator",
    description: "Convince two different players to make exactly the decision you suggested.",
    difficulty: 3,
    tag: "social",
    minPlayers: 3,
    isFeasible: (s, n) => n >= 3 && s.some((p) => getChallenge(p.challengeId).suggestable),
    evaluate({ records, isFinal }) {
      const distinct = new Set(records.flatMap((r) => r.manipulatedPlayers));
      return reach(distinct.size, 2, isFinal);
    }
  },
  GAMBLER: {
    id: "GAMBLER",
    name: "The Gambler",
    description: "Win a high-risk gamble.",
    difficulty: 1,
    tag: "risk",
    minPlayers: 2,
    isFeasible: (s) => s.some((p) => getChallenge(p.challengeId).category === "RISK" && p.challengeId !== "the-lottery"),
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.highRiskWins), 1, isFinal)
  },
  ORACLE: {
    id: "ORACLE",
    name: "The Oracle",
    description: "Make three correct predictions.",
    difficulty: 2,
    tag: "stealth",
    minPlayers: 2,
    isFeasible: (s) => categoriesOf(s).includes("PREDICTION"),
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.correctPredictions), 3, isFinal)
  },
  LIAR: {
    id: "LIAR",
    name: "The Liar",
    description: "Fool three players with your bluffs.",
    difficulty: 2,
    tag: "social",
    minPlayers: 3,
    isFeasible: (s, n) => n >= 3 && categoriesOf(s).includes("BLUFF"),
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.fooled), 3, isFinal)
  },
  SABOTEUR: {
    id: "SABOTEUR",
    name: "The Saboteur",
    description: "Land two sabotage abilities (BOMB or SWAP) that are not blocked.",
    difficulty: 2,
    tag: "combat",
    minPlayers: 2,
    isFeasible: (s) => s.filter((p) => !p.modifiers.includes("NO_ABILITIES")).length >= 2,
    evaluate: ({ records, isFinal }) => reach(sum(records, (r) => r.sabotagesLanded), 2, isFinal)
  }
};
function evaluateObjective(id, records, isFinal, playerCount, config) {
  const input = { records, isFinal, playerCount, config };
  return OBJECTIVES[id].evaluate(input);
}
var objectiveReward = (id, config) => config.objectiveRewards[OBJECTIVES[id].difficulty];
function assignObjectives(rng, playerIds, schedule) {
  const feasible = OBJECTIVE_IDS.map((id) => OBJECTIVES[id]).filter((o) => playerIds.length >= o.minPlayers && o.isFeasible(schedule, playerIds.length));
  const byDiff = { 1: [], 2: [], 3: [] };
  for (const o of feasible) byDiff[o.difficulty].push(o);
  const buckets = [rng.shuffle(byDiff[2] ?? []), rng.shuffle(byDiff[1] ?? []), rng.shuffle(byDiff[3] ?? [])];
  const deck = [];
  while (buckets.some((b) => b.length)) for (const b of buckets) if (b.length) deck.push(b.shift());
  if (deck.length === 0) throw new Error("No feasible objectives");
  const order = rng.shuffle(playerIds);
  const out = {};
  order.forEach((p, i) => {
    out[p] = deck[i % deck.length].id;
  });
  return out;
}

// src/engine/scoring/apply.ts
function applyDeltas(s, raws, source, round) {
  const applied = [];
  for (const raw of raws) {
    const p = s.players[raw.playerId];
    if (!p) continue;
    let points = Math.trunc(raw.points);
    let coins = Math.trunc(raw.coins);
    if (!s.config.allowNegativeScore && p.score + points < 0) points = -p.score;
    if (p.coins + coins < 0) coins = -p.coins;
    if (points === 0 && coins === 0) continue;
    p.score += points;
    p.coins += coins;
    const delta = { playerId: raw.playerId, points, coins, reason: raw.reason, source, round, scoreAfter: p.score, coinsAfter: p.coins };
    s.scoreHistory.push(delta);
    applied.push(delta);
  }
  return applied;
}

// src/engine/abilities/abilities.ts
var ABILITY_INFO = {
  BOMB: { name: "Bomb", description: "Disrupt another player's action this stage: it counts as if they did nothing.", needsTarget: true },
  SHIELD: { name: "Shield", description: "Block the next BOMB, SWAP or SPY aimed at you. Stays up until it blocks something.", needsTarget: false },
  SPY: { name: "Spy", description: "Peek at a player's coins, score, ability count, whether they've acted and a hint about their objective.", needsTarget: true },
  SWAP: { name: "Swap", description: "Exchange coins with a player (up to a fixed number of coins moves). Locked in coin-based challenges.", needsTarget: true }
};
var err = (code, message) => ({ code, message });
var notice = (rt, playerId, text) => {
  (rt.notices[playerId] ??= []).push(text);
};
function useAbility(s, user, ability, target, now) {
  const rt = s.runtime;
  if (s.phase !== "CHALLENGE" || !rt || rt.resolved) return err("WRONG_PHASE", "Abilities can only be used during a challenge.");
  if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err("DEADLINE_PASSED", "Time is up for this stage.");
  if (!ABILITY_IDS.includes(ability)) return err("INVALID_INPUT", "Unknown ability.");
  const me = s.players[user];
  if (!me || !rt.participants.includes(user)) return err("NOT_A_PLAYER", "You are not in this round.");
  const def = currentDef(s);
  if (rt.modifiers.includes("NO_ABILITIES")) return err("ABILITY_LOCKED", "Abilities are disabled this round.");
  if (!def.allowedAbilities.includes(ability)) return err("ABILITY_LOCKED", `${ABILITY_INFO[ability].name} is locked in ${def.name}.`);
  if (me.charges[ability] <= 0) return err("NO_CHARGES", `No ${ABILITY_INFO[ability].name} charges left.`);
  if (rt.usedAbility[user]) return err("ABILITY_ALREADY_USED", "You already used an ability this round.");
  const info = ABILITY_INFO[ability];
  let targetState = null;
  if (info.needsTarget) {
    if (!target || target === user || !rt.participants.includes(target) || !s.players[target]) return err("INVALID_TARGET", "Pick another player in this round.");
    targetState = s.players[target];
    if (targetState.connection === "left") return err("INVALID_TARGET", "That player has left.");
  } else if (target !== null && target !== user) {
    return err("INVALID_TARGET", "Shield protects only you.");
  }
  const stage = currentStage(s);
  if (ability === "BOMB") {
    if (!stageActors(s).includes(target)) return err("INVALID_TARGET", "That player has no action to disrupt right now.");
    if ((rt.bombed[stage.id] ?? []).includes(target)) return err("INVALID_TARGET", "That player is already disrupted.");
  }
  if (ability === "SWAP" && targetState.coins === me.coins) return err("INVALID_TARGET", "You and that player hold the same number of coins.");
  me.charges[ability] -= 1;
  rt.usedAbility[user] = true;
  const use = { user, ability, target: ability === "SHIELD" ? user : target, stageId: stage.id, at: now, blocked: false };
  if (ability === "SHIELD") {
    me.shieldActive = true;
    notice(rt, user, "Your shield is up. It will block the next hostile ability.");
    rt.abilityUses.push(use);
    return null;
  }
  const victim = targetState;
  rt.hostile.push({ actor: user, target: victim.id });
  const wanted = rt.flags.wanted === victim.id;
  if (victim.shieldActive && !wanted) {
    victim.shieldActive = false;
    use.blocked = true;
    rt.abilityUses.push(use);
    notice(rt, victim.id, `Your shield blocked a ${ABILITY_INFO[ability].name}!`);
    notice(rt, user, `${victim.name}'s shield blocked your ${ABILITY_INFO[ability].name}.`);
    rt.feed.push({ at: now, text: `A shield blocked a ${ABILITY_INFO[ability].name} aimed at ${victim.name}.` });
    return null;
  }
  if (ability === "BOMB") {
    (rt.bombed[stage.id] ??= []).push(victim.id);
    notice(rt, victim.id, "You were hit by a BOMB. Your action this stage is disrupted.");
    notice(rt, user, `Your BOMB hit ${victim.name}.`);
    rt.feed.push({ at: now, text: `${victim.name} was hit by a BOMB!` });
  } else if (ability === "SPY") {
    (rt.intel[user] ??= []).push({
      target: victim.id,
      round: rt.round,
      coins: victim.coins,
      score: victim.score,
      totalCharges: Object.values(victim.charges).reduce((a, b) => a + b, 0),
      hasActed: rt.subs[stage.id]?.[victim.id] !== void 0,
      objectiveHint: OBJECTIVES[victim.objectiveId].tag
    });
    notice(rt, user, `You peeked at ${victim.name}.`);
  } else {
    const diff = victim.coins - me.coins;
    const shift = Math.max(-s.config.swapMaxTransfer, Math.min(s.config.swapMaxTransfer, diff));
    applyDeltas(
      s,
      [
        { playerId: user, points: 0, coins: shift, reason: `SWAP with ${victim.name}` },
        { playerId: victim.id, points: 0, coins: -shift, reason: `SWAP with ${me.name}` }
      ],
      "ability",
      rt.round
    );
    notice(rt, victim.id, "Someone swapped coins with you.");
    notice(rt, user, `You swapped coins with ${victim.name} (${shift > 0 ? "+" : ""}${shift}).`);
    rt.feed.push({ at: now, text: `${victim.name} was hit by a SWAP.` });
  }
  rt.abilityUses.push(use);
  return null;
}

// src/engine/events/events.ts
var lowest = (ctx) => ctx.ranking[ctx.ranking.length - 1];
var leader = (ctx) => ctx.ranking[0];
var EVENTS = {
  TAX_DAY: {
    id: "TAX_DAY",
    name: "Tax Day",
    description: "Everyone loses one coin.",
    minPlayers: 2,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: [],
    duration: "instant",
    isEligible: (ctx) => ctx.players.some((p) => (ctx.coins[p] ?? 0) > 0),
    apply: (ctx) => ({
      announcement: "TAX DAY! Everyone pays one coin to the house.",
      deltas: ctx.players.map((playerId) => ({ playerId, points: 0, coins: -1, reason: "Tax Day" }))
    })
  },
  DOUBLE_TROUBLE: {
    id: "DOUBLE_TROUBLE",
    name: "Double Trouble",
    description: "Points won in this round's challenge are doubled.",
    minPlayers: 2,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: [],
    duration: "round",
    isEligible: () => true,
    apply: () => ({ announcement: "DOUBLE TROUBLE! Rewards are doubled this round.", deltas: [], rewardMultiplier: 2 })
  },
  TRUST_ISSUES: {
    id: "TRUST_ISSUES",
    name: "Trust Issues",
    description: "All active alliances become public knowledge.",
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ["IDENTITY_CRISIS"],
    duration: "instant",
    isEligible: (ctx) => ctx.activeAlliances.length > 0,
    apply: () => ({ announcement: "TRUST ISSUES! Every alliance is now public.", deltas: [], revealAlliances: true })
  },
  REVERSE_PSYCHOLOGY: {
    id: "REVERSE_PSYCHOLOGY",
    name: "Reverse Psychology",
    description: "The lowest-ranked player gets +2 coins and a free SHIELD charge.",
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ["RICH_GET_RICHER"],
    duration: "instant",
    isEligible: (ctx) => (ctx.scores[leader(ctx)] ?? 0) > (ctx.scores[lowest(ctx)] ?? 0),
    apply: (ctx) => {
      const p = lowest(ctx);
      return {
        announcement: "REVERSE PSYCHOLOGY! The player in last place gets a helping hand.",
        deltas: [{ playerId: p, points: 0, coins: 2, reason: "Reverse Psychology" }],
        chargeGrants: [{ playerId: p, ability: "SHIELD", amount: 1 }]
      };
    }
  },
  IDENTITY_CRISIS: {
    id: "IDENTITY_CRISIS",
    name: "Identity Crisis",
    description: "Two players secretly swap their objectives.",
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 3,
    incompatibleWith: ["TRUST_ISSUES"],
    duration: "instant",
    isEligible: (ctx) => ctx.players.length >= 3,
    apply: (ctx) => {
      const [a, b] = ctx.rng.sample(ctx.players, 2);
      return { announcement: "IDENTITY CRISIS! Two players have swapped objectives. Check your mission.", deltas: [], objectiveSwap: [a, b] };
    }
  },
  RICH_GET_RICHER: {
    id: "RICH_GET_RICHER",
    name: "Rich Get Richer",
    description: "The leader gains +3 points but becomes WANTED: no shield protects them this round.",
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ["REVERSE_PSYCHOLOGY"],
    duration: "round",
    isEligible: () => true,
    apply: (ctx) => {
      const p = leader(ctx);
      return {
        announcement: "RICH GET RICHER! The leader gets a bonus... and a target on their back.",
        deltas: [{ playerId: p, points: 3, coins: 0, reason: "Rich Get Richer" }],
        wanted: p
      };
    }
  },
  SILENT_TREATMENT: {
    id: "SILENT_TREATMENT",
    name: "Silent Treatment",
    description: "Chat is disabled during this round's decisions.",
    minPlayers: 2,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ["CHAOS_VOTE"],
    duration: "round",
    isEligible: () => true,
    apply: () => ({ announcement: "SILENT TREATMENT! No talking this round.", deltas: [], chatDisabled: true })
  },
  CHAOS_VOTE: {
    id: "CHAOS_VOTE",
    name: "Chaos Vote",
    description: "Everyone may secretly nominate a player. The most-nominated player loses 2 points.",
    minPlayers: 3,
    earliestRound: 2,
    latestRound: 4,
    incompatibleWith: ["SILENT_TREATMENT"],
    duration: "round",
    isEligible: (ctx) => ctx.players.length >= 3,
    apply: () => ({ announcement: "CHAOS VOTE! Secretly nominate someone. The most-nominated player pays.", deltas: [], chaosVote: true })
  }
};
function areCompatible(a, b) {
  return !EVENTS[a].incompatibleWith.includes(b) && !EVENTS[b].incompatibleWith.includes(a);
}
function scheduleEvents(rng, schedule, playerCount, probability, maxEvents) {
  const chosen = [];
  return schedule.map((plan) => {
    if (chosen.length >= maxEvents || !rng.chance(probability)) return plan;
    const options = EVENT_IDS.filter(
      (id) => EVENTS[id].minPlayers <= playerCount && plan.round >= EVENTS[id].earliestRound && plan.round <= EVENTS[id].latestRound && !chosen.includes(id) && chosen.every((c) => areCompatible(c, id))
    );
    if (options.length === 0) return plan;
    const eventId = rng.pick(options);
    chosen.push(eventId);
    return { ...plan, eventId };
  });
}
function resolveChaosVote(nominations) {
  const counts = {};
  for (const t of Object.values(nominations)) counts[t] = (counts[t] ?? 0) + 1;
  const best = Math.max(0, ...Object.values(counts));
  const losers = best > 0 ? Object.keys(counts).filter((k) => counts[k] === best) : [];
  const deltas = [];
  for (const l of losers) deltas.push({ playerId: l, points: losers.length === 1 ? -2 : -1, coins: 0, reason: "Chaos Vote" });
  for (const [nominator, target] of Object.entries(nominations)) {
    if (losers.includes(target)) deltas.push({ playerId: nominator, points: 1, coins: 0, reason: "Nominated the Chaos Vote loser" });
  }
  return { deltas, losers, counts };
}

// src/engine/rules/config.ts
var DEFAULT_CONFIG = {
  totalRounds: 4,
  minPlayers: 2,
  maxPlayers: 10,
  startingCoinsOptions: [3, 4, 5],
  /** Final ranking points = score + floor(coins * rate). */
  coinToPointRate: 0.5,
  allowNegativeScore: false,
  phaseDurationsMs: {
    objectives: 1e4,
    roundIntro: 6e3,
    reveal: 12e3,
    scoreUpdate: 5e3
  },
  stageDurationScale: 1,
  /** Multiplies all points a challenge of this category awards or removes. */
  categoryMultiplier: {
    BLUFF: 1,
    PREDICTION: 1,
    NEGOTIATION: 1,
    RISK: 1,
    VOTING: 1,
    STRATEGY: 1
  },
  /** Per-challenge override multiplier by challenge id. */
  challengeWeights: {},
  /** Objective reward points by difficulty (1 easy, 2 medium, 3 hard). */
  objectiveRewards: { 1: 4, 2: 6, 3: 8 },
  collectorTarget: 3,
  eventProbability: 0.6,
  maxEventsPerMatch: 2,
  modifierProbability: 0.3,
  reconnectGraceMs: 6e4,
  maxSuggestionsPerRound: 2,
  maxActiveAlliancesPerPlayer: 2,
  allianceLifetimeRounds: 2,
  swapMaxTransfer: 3
};
function mergeConfig(overrides) {
  if (!overrides) return structuredClone(DEFAULT_CONFIG);
  return {
    ...structuredClone(DEFAULT_CONFIG),
    ...overrides,
    phaseDurationsMs: { ...DEFAULT_CONFIG.phaseDurationsMs, ...overrides.phaseDurationsMs ?? {} },
    categoryMultiplier: { ...DEFAULT_CONFIG.categoryMultiplier, ...overrides.categoryMultiplier ?? {} },
    challengeWeights: { ...DEFAULT_CONFIG.challengeWeights, ...overrides.challengeWeights ?? {} },
    objectiveRewards: { ...DEFAULT_CONFIG.objectiveRewards, ...overrides.objectiveRewards ?? {} }
  };
}

// src/engine/scoring/scoring.ts
var effectiveScore = (p, config) => p.score + Math.floor(p.coins * config.coinToPointRate);
var wins = (records) => (records ?? []).filter((r) => r.wonChallenge).length;
function rankPlayers(state) {
  const cfg = state.config;
  return [...state.playerOrder].sort((a, b) => {
    const pa = state.players[a];
    const pb = state.players[b];
    return effectiveScore(pb, cfg) - effectiveScore(pa, cfg) || Number(pb.objectiveStatus === "completed" && pb.objectiveRewardPaid) - Number(pa.objectiveStatus === "completed" && pa.objectiveRewardPaid) || pb.coins - pa.coins || wins(state.playerRounds[b]) - wins(state.playerRounds[a]) || hashString(`${state.seed}|tie|${a}`) - hashString(`${state.seed}|tie|${b}`);
  });
}
var ROLLED_PROFILE = {
  STANDARD: { pos: 1, neg: 1 },
  HIGH_ROLLER: { cat: "RISK", pos: 1.5, neg: 1.5 },
  SLOW_BURN: { pos: 1, neg: 0.75 }
};
function roundNonZero(original, scaled) {
  const r = Math.sign(scaled) * Math.round(Math.abs(scaled));
  if (r === 0 && original !== 0) return Math.sign(original);
  return r || 0;
}
function scaleChallengeDeltas(deltas, def, config, profile, modifiers, flags) {
  const base = (config.categoryMultiplier[def.category] ?? 1) * (config.challengeWeights[def.id] ?? 1) * (modifiers.includes("HIGH_STAKES") ? 1.5 : 1);
  const prof = ROLLED_PROFILE[profile];
  const profileApplies = !prof.cat || prof.cat === def.category;
  return deltas.map((d) => {
    if (d.points === 0) return { ...d };
    const factor = d.points > 0 ? base * (profileApplies ? prof.pos : 1) * flags.rewardMultiplier : base * (profileApplies ? prof.neg : 1);
    return { ...d, points: roundNonZero(d.points, d.points * factor) };
  });
}

// src/engine/state-machine/machine.ts
var TRANSITIONS = {
  LOBBY: ["READY_CHECK", "CLOSED"],
  READY_CHECK: ["LOBBY", "INITIALIZING", "CLOSED"],
  INITIALIZING: ["OBJECTIVES"],
  OBJECTIVES: ["ROUND_INTRO"],
  ROUND_INTRO: ["CHALLENGE"],
  CHALLENGE: ["RESOLUTION"],
  RESOLUTION: ["REVEAL"],
  REVEAL: ["SCORE_UPDATE"],
  SCORE_UPDATE: ["ROUND_INTRO", "FINAL_SCORING"],
  FINAL_SCORING: ["RESULTS"],
  RESULTS: ["LOBBY", "CLOSED"],
  CLOSED: []
};
var InvalidTransitionError = class extends Error {
  constructor(from, to) {
    super(`Invalid phase transition: ${from} -> ${to}`);
    this.from = from;
    this.to = to;
    this.name = "InvalidTransitionError";
  }
  from;
  to;
};
function canTransition(from, to) {
  return TRANSITIONS[from].includes(to);
}
function assertTransition(from, to) {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

// src/engine/stats/stats.ts
function summarizeRecords(records) {
  const sum2 = (f) => records.reduce((a, r) => a + f(r), 0);
  return {
    betrayals: sum2((r) => r.betrayals),
    timesBetrayed: sum2((r) => r.timesBetrayed),
    manipulations: sum2((r) => r.manipulatedPlayers.length),
    pointsLost: sum2((r) => r.pointsLost),
    pointsGained: sum2((r) => r.pointsGained),
    votesReceived: sum2((r) => r.votesReceived),
    riskWins: sum2((r) => r.riskWins),
    riskLosses: sum2((r) => r.riskLosses),
    correctPredictions: sum2((r) => r.correctPredictions),
    challengeWins: sum2((r) => r.wonChallenge ? 1 : 0),
    worstRank: records.length ? Math.max(...records.map((r) => r.rank)) : 1
  };
}
var AWARD_DEFS = [
  { id: "CEO_OF_BETRAYAL", name: "CEO of Betrayal", description: "Betrayed the most people.", min: 1, stat: (s) => s.betrayals },
  { id: "PROFESSIONAL_VICTIM", name: "Professional Victim", description: "Was betrayed more than anyone else.", min: 1, stat: (s) => s.timesBetrayed },
  { id: "HUMAN_COIN_FLIP", name: "Human Coin Flip", description: "Took the most gambles and let fate decide.", min: 2, stat: (s) => s.riskWins + s.riskLosses },
  { id: "MASTER_MANIPULATOR", name: "Master Manipulator", description: "Talked the most players into their decisions.", min: 1, stat: (s) => s.manipulations },
  { id: "WALKING_DISASTER", name: "Walking Disaster", description: "Lost the most points over the match.", min: 5, stat: (s) => s.pointsLost },
  { id: "MOST_WANTED", name: "Most Wanted", description: "Collected the most votes against them.", min: 2, stat: (s) => s.votesReceived },
  { id: "BIGGEST_COMEBACK", name: "Biggest Comeback", description: "Climbed furthest from their lowest rank to their final rank.", min: 2, stat: (s, finalRank) => s.worstRank - finalRank },
  { id: "UNLUCKIEST_PLAYER", name: "Unluckiest Player", description: "Lost the most gambles.", min: 2, stat: (s) => s.riskLosses }
];
function computeAwards(s, finalRanks) {
  const summaries = {};
  for (const id of s.playerOrder) summaries[id] = summarizeRecords(s.playerRounds[id] ?? []);
  const awards = [];
  for (const def of AWARD_DEFS) {
    const scored = s.playerOrder.map((id) => ({ id, value: def.stat(summaries[id], finalRanks[id] ?? 1) }));
    const best = Math.max(...scored.map((x) => x.value));
    if (best < def.min) continue;
    const tied = scored.filter((x) => x.value === best).sort((a, b) => hashString(`${s.seed}|${def.id}|${a.id}`) - hashString(`${s.seed}|${def.id}|${b.id}`));
    awards.push({ id: def.id, name: def.name, description: def.description, playerId: tied[0].id, value: best });
  }
  return awards;
}

// src/engine/match.ts
var err2 = (code, message) => ({ code, message });
var fail = (code, message) => ({ ok: false, error: err2(code, message) });
function mutate(state, fn) {
  const s = structuredClone(state);
  const before = s.timeline.length;
  const result = fn(s);
  if (result === "noop") return { ok: true, state, events: [], noop: true };
  if (result) return { ok: false, error: result };
  s.version += 1;
  return { ok: true, state: s, events: s.timeline.slice(before) };
}
function log(s, now, type, text, playerIds) {
  s.timeline.push({ at: now, round: s.round, type, text, playerIds });
}
function enterPhase(s, to, now, durationMs) {
  assertTransition(s.phase, to);
  s.phase = to;
  s.phaseDeadline = durationMs === null ? null : now + durationMs;
}
var nameOf = (s, id) => s.players[id]?.name ?? id;
function createMatch(input) {
  const config = mergeConfig(input.config);
  const n = input.players.length;
  if (n < config.minPlayers || n > config.maxPlayers) return fail("INVALID_INPUT", `A match needs ${config.minPlayers}-${config.maxPlayers} players.`);
  const ids = input.players.map((p) => p.id);
  if (new Set(ids).size !== n || ids.some((id) => typeof id !== "string" || !id)) return fail("INVALID_INPUT", "Player ids must be unique, non-empty strings.");
  if (!input.seed) return fail("INVALID_INPUT", "A match seed is required.");
  const seed = input.seed;
  const rulesRng = rngFor(seed, "rules");
  const rules = {
    startingCoins: rulesRng.pick(config.startingCoinsOptions),
    boostedAbility: rulesRng.pick(ABILITY_IDS),
    rewardProfile: rulesRng.pick(["STANDARD", "HIGH_ROLLER", "SLOW_BURN"])
  };
  const challengeIds = selectChallenges(rngFor(seed, "challenges"), n, config.totalRounds, config);
  const modifiers = selectModifiers(rngFor(seed, "modifiers"), config.totalRounds, config);
  let schedule = buildSchedule(rngFor(seed, "schedule"), challengeIds, modifiers);
  schedule = scheduleEvents(rngFor(seed, "events"), schedule, n, config.eventProbability, config.maxEventsPerMatch);
  const objectives = assignObjectives(rngFor(seed, "objectives"), ids, schedule);
  const players = {};
  for (const p of input.players) {
    const charges = Object.fromEntries(ABILITY_IDS.map((a) => [a, a === rules.boostedAbility ? 2 : 1]));
    players[p.id] = {
      id: p.id,
      name: String(p.name).slice(0, 24),
      avatar: String(p.avatar).slice(0, 32),
      score: 0,
      coins: rules.startingCoins,
      items: 0,
      charges,
      shieldActive: false,
      connection: "connected",
      disconnectedAt: null,
      objectiveId: objectives[p.id],
      objectiveSinceRound: 1,
      objectiveStatus: "in_progress",
      objectiveCompletedRound: null,
      objectiveRewardPaid: false
    };
  }
  const state = {
    version: 1,
    matchId: input.matchId,
    seed,
    config,
    rules,
    phase: "INITIALIZING",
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
    completedAt: null
  };
  log(state, input.now, "match_started", `Match started with ${n} players.`);
  enterPhase(state, "OBJECTIVES", input.now, config.phaseDurationsMs.objectives);
  return { ok: true, state, events: state.timeline.slice() };
}
function stageDurationMs(s, rt, durationSec) {
  const speed = rt.modifiers.includes("SPEED_ROUND") ? 0.6 : 1;
  return Math.max(1, Math.round(durationSec * 1e3 * s.config.stageDurationScale * speed));
}
function activeCount(s) {
  return s.playerOrder.filter((id) => s.players[id].connection !== "left").length;
}
function beginRound(s, round, now) {
  const plan = s.schedule[round - 1];
  const def = getChallenge(plan.challengeId);
  const participants = s.playerOrder.filter((id) => s.players[id].connection !== "left");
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
    resolved: false
  };
  applyScheduledEvent(s, plan, now);
  const setup = def.setup?.(makeCtx(s, def.stages[0]?.id));
  if (setup) {
    const rt = s.runtime;
    rt.setup = { public: setup.public ?? {}, hidden: setup.hidden ?? {}, secret: setup.secret ?? {} };
  }
  log(s, now, "round_start", `Round ${round}: ${def.name}`);
  enterPhase(s, "ROUND_INTRO", now, s.config.phaseDurationsMs.roundIntro);
}
function applyScheduledEvent(s, plan, now) {
  const rt = s.runtime;
  if (!plan.eventId) return;
  const def = EVENTS[plan.eventId];
  const ranking = rankPlayers(s).filter((id) => rt.participants.includes(id));
  const ctx = {
    round: rt.round,
    players: rt.participants,
    scores: Object.fromEntries(s.playerOrder.map((id) => [id, s.players[id].score])),
    coins: Object.fromEntries(s.playerOrder.map((id) => [id, s.players[id].coins])),
    ranking,
    activeAlliances: s.alliances.filter((a) => a.status === "active"),
    rng: rngFor(s.seed, "event", rt.round),
    config: s.config
  };
  if (!def.isEligible(ctx)) return;
  const eff = def.apply(ctx);
  rt.eventId = def.id;
  rt.eventAnnouncement = eff.announcement;
  if (eff.rewardMultiplier) rt.flags.rewardMultiplier = eff.rewardMultiplier;
  if (eff.chatDisabled) rt.flags.chatDisabled = true;
  if (eff.wanted) rt.flags.wanted = eff.wanted;
  if (eff.chaosVote) rt.flags.chaosVote = true;
  applyDeltas(s, eff.deltas, "event", rt.round);
  for (const g of eff.chargeGrants ?? []) s.players[g.playerId].charges[g.ability] += g.amount;
  if (eff.revealAlliances) {
    for (const a of s.alliances) if (a.status === "active") a.public = true;
  }
  if (eff.objectiveSwap) {
    const [a, b] = eff.objectiveSwap.map((id) => s.players[id]);
    [a.objectiveId, b.objectiveId] = [b.objectiveId, a.objectiveId];
    for (const p of [a, b]) {
      p.objectiveSinceRound = rt.round;
      p.objectiveStatus = "in_progress";
      p.objectiveCompletedRound = null;
    }
  }
  log(s, now, "event", eff.announcement);
}
function startChallenge(s, now) {
  const rt = s.runtime;
  rt.stageIndex = 0;
  rt.stageDeadline = now + stageDurationMs(s, rt, currentStage(s).durationSec);
  enterPhase(s, "CHALLENGE", now, null);
  s.phaseDeadline = rt.stageDeadline;
}
function stageComplete(s) {
  const rt = s.runtime;
  const stage = currentStage(s);
  const connected = stageActors(s).filter((p) => s.players[p].connection === "connected");
  if (connected.length === 0) return false;
  return connected.every((p) => rt.subs[stage.id]?.[p] !== void 0);
}
function closeStage(s, now) {
  const rt = s.runtime;
  const def = currentDef(s);
  const stage = currentStage(s);
  const actors = stageActors(s);
  const subs = rt.subs[stage.id] ??= {};
  const meta = rt.subMeta[stage.id] ??= {};
  const bombed = rt.bombed[stage.id] ?? [];
  for (const pid of actors) {
    const isBombed = bombed.includes(pid);
    if (isBombed || subs[pid] === void 0) {
      subs[pid] = def.defaultPayload(makeCtx(s, stage.id), stage.id, pid) ?? null;
      meta[pid] = { at: now, auto: true, reason: isBombed ? "bombed" : "missing" };
    }
  }
  const extra = def.onStageEnd?.(makeCtx(s, stage.id), stage.id);
  if (extra) {
    rt.setup.public = { ...rt.setup.public, ...extra.public ?? {} };
    rt.setup.hidden = { ...rt.setup.hidden, ...extra.hidden ?? {} };
    rt.setup.secret = { ...rt.setup.secret, ...extra.secret ?? {} };
  }
  if (rt.stageIndex + 1 < def.stages.length) {
    rt.stageIndex += 1;
    rt.stageDeadline = now + stageDurationMs(s, rt, currentStage(s).durationSec);
    s.phaseDeadline = rt.stageDeadline;
  } else {
    resolveRound(s, now);
  }
}
function computeManipulations(rt) {
  const out = [];
  const stage = "main";
  for (const sug of rt.suggestions) {
    const meta = rt.subMeta[stage]?.[sug.to];
    const sub = rt.subs[stage]?.[sug.to];
    if (!meta || meta.auto || sub == null || meta.at < sug.at) continue;
    if (canonical(sub) === canonical(sug.payload) && !out.some((m) => m.from === sug.from && m.to === sug.to)) out.push({ from: sug.from, to: sug.to });
  }
  return out;
}
function resolveRound(s, now) {
  enterPhase(s, "RESOLUTION", now, null);
  const rt = s.runtime;
  if (rt.resolved) return;
  rt.resolved = true;
  const def = currentDef(s);
  const lastStage = def.stages[def.stages.length - 1]?.id;
  const res = def.resolve(makeCtx(s, lastStage));
  const facts = emptyFacts(res.facts);
  const scaled = scaleChallengeDeltas(res.deltas, def, s.config, s.rules.rewardProfile, rt.modifiers, rt.flags);
  applyDeltas(s, scaled, "challenge", rt.round);
  if (rt.flags.chaosVote) {
    const cv = resolveChaosVote(rt.chaosNominations);
    applyDeltas(s, cv.deltas, "event", rt.round);
    if (cv.losers.length) log(s, now, "chaos_vote", `Chaos Vote: ${cv.losers.map((id) => nameOf(s, id)).join(", ")} took the hit.`, cv.losers);
  }
  const manipulations = computeManipulations(rt);
  for (const [a, b] of facts.pacts) {
    s.alliances.push({ id: `a${s.alliances.length + 1}`, kind: "pact", members: [a, b], accepted: [a, b], status: "active", origin: "pact", createdRound: rt.round, public: false });
  }
  const roundPoints = {};
  for (const d of s.scoreHistory) if (d.round === rt.round && (d.source === "challenge" || d.source === "ability")) roundPoints[d.playerId] = (roundPoints[d.playerId] ?? 0) + d.points;
  const hostile = [...facts.hostile, ...rt.hostile];
  const found = /* @__PURE__ */ new Map();
  for (const h of hostile) {
    const al = s.alliances.find((a) => a.status === "active" && a.members.includes(h.actor) && a.members.includes(h.target));
    if (al) found.set(`${al.id}:${h.actor}>${h.target}`, { al, actor: h.actor, victim: h.target });
  }
  const betrayalsNew = [];
  for (const { al, actor, victim } of found.values()) {
    betrayalsNew.push({ round: rt.round, allianceId: al.id, betrayer: actor, victim, success: (roundPoints[actor] ?? 0) > (roundPoints[victim] ?? 0) });
  }
  for (const b of betrayalsNew) {
    s.alliances.find((a) => a.id === b.allianceId).status = "betrayed";
    log(s, now, "betrayal", `${nameOf(s, b.betrayer)} betrayed ${nameOf(s, b.victim)}!`, [b.betrayer, b.victim]);
  }
  s.allianceBetrayals.push(...betrayalsNew);
  const ranking = rankPlayers(s);
  const n = s.playerOrder.length;
  const eff = (id) => effectiveScore(s.players[id], s.config);
  const minEff = Math.min(...s.playerOrder.map(eff));
  const maxCoins = Math.max(...s.playerOrder.map((id) => s.players[id].coins));
  const explicit = new Set(facts.betrayals.map((b) => `${b.betrayer}>${b.victim}`));
  const winners = res.winners.filter((id) => s.players[id]);
  for (const id of s.playerOrder) {
    const p = s.players[id];
    const mine = s.scoreHistory.filter((d) => d.round === rt.round && d.playerId === id && d.source !== "objective");
    const uses = rt.abilityUses;
    const landed = uses.filter((u) => u.user === id && (u.ability === "BOMB" || u.ability === "SWAP") && !u.blocked).length;
    const record = {
      round: rt.round,
      category: def.category,
      isVoteRound: def.category === "VOTING",
      scoreAfter: p.score,
      coinsAfter: p.coins,
      rank: ranking.indexOf(id) + 1,
      isLast: n >= 2 && eff(id) === minEff && s.playerOrder.filter((o) => eff(o) === minEff).length === 1,
      hasMostCoins: p.coins === maxCoins && s.playerOrder.filter((o) => s.players[o].coins === maxCoins).length === 1,
      wonChallenge: winners.includes(id),
      pointsGained: mine.filter((d) => d.points > 0).reduce((a, d) => a + d.points, 0),
      pointsLost: -mine.filter((d) => d.points < 0).reduce((a, d) => a + d.points, 0),
      votedOut: facts.votedOut.includes(id),
      votesReceived: facts.votesReceived[id] ?? 0,
      correctPredictions: facts.correctPredictions[id] ?? 0,
      betrayals: facts.betrayals.filter((b) => b.betrayer === id).length + betrayalsNew.filter((b) => b.betrayer === id && !explicit.has(`${b.betrayer}>${b.victim}`)).length,
      timesBetrayed: facts.betrayals.filter((b) => b.victim === id).length,
      allianceBetrayals: betrayalsNew.filter((b) => b.betrayer === id).length,
      successfulAllianceBetrayals: betrayalsNew.filter((b) => b.betrayer === id && b.success).length,
      manipulatedPlayers: manipulations.filter((m) => m.from === id).map((m) => m.to),
      fooled: facts.fooled[id] ?? 0,
      sabotagesLanded: landed,
      sabotagesBlocked: uses.filter((u) => u.target === id && u.blocked).length,
      timesSabotaged: uses.filter((u) => u.target === id && u.user !== id && !u.blocked && (u.ability === "BOMB" || u.ability === "SWAP")).length,
      highRiskWins: facts.highRiskWins.includes(id) ? 1 : 0,
      riskWins: facts.riskWins.includes(id) ? 1 : 0,
      riskLosses: facts.riskLosses.includes(id) ? 1 : 0,
      afk: Object.values(rt.subMeta).some((m) => m[id]?.auto && m[id]?.reason === "missing")
    };
    s.playerRounds[id].push(record);
    p.items = s.playerRounds[id].filter((r) => r.wonChallenge).length;
  }
  for (const id of s.playerOrder) {
    const p = s.players[id];
    const recs = s.playerRounds[id].filter((r) => r.round >= p.objectiveSinceRound);
    const ev = evaluateObjective(p.objectiveId, recs, false, n, s.config);
    p.objectiveStatus = ev.status;
    if (ev.status === "completed" && p.objectiveCompletedRound === null) p.objectiveCompletedRound = rt.round;
  }
  for (const a of s.alliances) {
    if (a.status === "pending") a.status = "declined";
    else if (a.status === "active" && rt.round >= a.createdRound + s.config.allianceLifetimeRounds) a.status = "ended";
  }
  const roundDeltas = s.scoreHistory.filter((d) => d.round === rt.round);
  const result = {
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
    scoreboard: ranking.map((id, i) => ({ playerId: id, score: s.players[id].score, coins: s.players[id].coins, rank: i + 1 }))
  };
  s.results.push(result);
  log(s, now, "round_resolved", res.reveal.headline);
  enterPhase(s, "REVEAL", now, s.config.phaseDurationsMs.reveal);
}
function finalize(s, now) {
  enterPhase(s, "FINAL_SCORING", now, null);
  const n = s.playerOrder.length;
  for (const id of s.playerOrder) {
    const p = s.players[id];
    const recs = s.playerRounds[id].filter((r) => r.round >= p.objectiveSinceRound);
    const ev = evaluateObjective(p.objectiveId, recs, true, n, s.config);
    p.objectiveStatus = ev.status;
    if (ev.status === "completed") {
      if (p.objectiveCompletedRound === null) p.objectiveCompletedRound = s.round;
      applyDeltas(s, [{ playerId: id, points: objectiveReward(p.objectiveId, s.config), coins: 0, reason: `Objective complete: ${OBJECTIVES[p.objectiveId].name}` }], "objective", s.round);
      p.objectiveRewardPaid = true;
      log(s, now, "objective", `${p.name} completed their secret objective: ${OBJECTIVES[p.objectiveId].name}!`, [id]);
    }
  }
  const ranking = rankPlayers(s);
  const ranks = Object.fromEntries(ranking.map((id, i) => [id, i + 1]));
  s.final = {
    ranking: ranking.map((id, i) => {
      const p = s.players[id];
      const coinBonus = Math.floor(p.coins * s.config.coinToPointRate);
      return {
        playerId: id,
        rank: i + 1,
        score: p.score,
        coins: p.coins,
        coinBonus,
        total: p.score + coinBonus,
        objectiveId: p.objectiveId,
        objectiveCompleted: p.objectiveStatus === "completed",
        objectiveReward: p.objectiveRewardPaid ? objectiveReward(p.objectiveId, s.config) : 0
      };
    }),
    winners: [ranking[0]],
    awards: computeAwards(s, ranks)
  };
  s.completedAt = now;
  log(s, now, "match_complete", `${nameOf(s, ranking[0])} wins!`, [ranking[0]]);
  enterPhase(s, "RESULTS", now, null);
}
function advance(s, now) {
  let changed = false;
  if (s.phase !== "RESULTS" && s.phase !== "CLOSED") {
    for (const id of s.playerOrder) {
      const p = s.players[id];
      if (p.connection === "disconnected" && p.disconnectedAt !== null && now - p.disconnectedAt >= s.config.reconnectGraceMs) {
        p.connection = "left";
        log(s, now, "player_left", `${p.name} left the match.`, [id]);
        changed = true;
      }
    }
  }
  for (let guard = 0; guard < 20; guard++) {
    const due = s.phaseDeadline !== null && now >= s.phaseDeadline;
    switch (s.phase) {
      case "OBJECTIVES":
        if (!due) return changed;
        beginRound(s, 1, now);
        break;
      case "ROUND_INTRO":
        if (!due) return changed;
        startChallenge(s, now);
        break;
      case "CHALLENGE":
        if (!due && !stageComplete(s)) return changed;
        closeStage(s, now);
        break;
      case "REVEAL":
        if (!due) return changed;
        enterPhase(s, "SCORE_UPDATE", now, s.config.phaseDurationsMs.scoreUpdate);
        break;
      case "SCORE_UPDATE":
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
function tick(state, now) {
  return mutate(state, (s) => advance(s, now) ? void 0 : "noop");
}
function submitAction(state, input, now) {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (s.phase !== "CHALLENGE" || !rt || rt.resolved) return err2("WRONG_PHASE", "No decision is being collected right now.");
    const player = s.players[input.playerId];
    if (!player || !rt.participants.includes(input.playerId)) return err2("NOT_A_PLAYER", "You are not in this round.");
    const stage = currentStage(s);
    if (input.stageId !== stage.id) return err2("WRONG_STAGE", "That stage is not active.");
    if (!stageActors(s).includes(input.playerId)) return err2("NOT_AN_ACTOR", "You do not act in this stage.");
    if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err2("DEADLINE_PASSED", "Time is up for this stage.");
    const existing = rt.subs[stage.id]?.[input.playerId];
    if (existing !== void 0) {
      if (input.key && rt.subMeta[stage.id]?.[input.playerId]?.key === input.key) return "noop";
      return err2("DUPLICATE_SUBMISSION", "You already submitted this stage.");
    }
    let payload;
    try {
      const json = JSON.stringify(input.payload);
      if (json === void 0 || json.length > 2e3) return err2("INVALID_PAYLOAD", "Invalid submission.");
      payload = JSON.parse(json);
    } catch {
      return err2("INVALID_PAYLOAD", "Invalid submission.");
    }
    let problem;
    try {
      problem = currentDef(s).validate(makeCtx(s, stage.id), stage.id, input.playerId, payload);
    } catch {
      problem = "Invalid submission.";
    }
    if (problem) return err2("INVALID_PAYLOAD", problem);
    (rt.subs[stage.id] ??= {})[input.playerId] = payload;
    (rt.subMeta[stage.id] ??= {})[input.playerId] = { at: now, auto: false, key: input.key };
    advance(s, now);
  });
}
function useAbilityAction(state, user, ability, target, now) {
  return mutate(state, (s) => useAbility(s, user, ability, target, now) ?? void 0);
}
function suggestDecision(state, from, to, payload, now) {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (s.phase !== "CHALLENGE" || !rt || rt.resolved) return err2("WRONG_PHASE", "Suggestions are only possible during a challenge.");
    const def = currentDef(s);
    if (!def.suggestable || currentStage(s).id !== "main") return err2("NOT_ALLOWED", "You cannot suggest decisions in this challenge.");
    if (rt.flags.chatDisabled) return err2("NOT_ALLOWED", "Silent Treatment: no talking this round.");
    if (!rt.participants.includes(from) || !rt.participants.includes(to) || from === to) return err2("INVALID_TARGET", "Pick another player in this round.");
    if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err2("DEADLINE_PASSED", "Time is up.");
    if (rt.suggestions.filter((x) => x.from === from).length >= s.config.maxSuggestionsPerRound) return err2("NOT_ALLOWED", "No suggestions left this round.");
    if (rt.suggestions.some((x) => x.from === from && x.to === to)) return err2("DUPLICATE_SUBMISSION", "You already made a suggestion to that player.");
    let problem;
    try {
      problem = def.validate(makeCtx(s, "main"), "main", to, payload);
    } catch {
      problem = "Invalid suggestion.";
    }
    if (problem) return err2("INVALID_PAYLOAD", problem);
    rt.suggestions.push({ from, to, payload: JSON.parse(JSON.stringify(payload)), at: now });
  });
}
function nominate(state, from, target, now) {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (s.phase !== "CHALLENGE" || !rt || rt.resolved || !rt.flags.chaosVote) return err2("NOT_ALLOWED", "There is no Chaos Vote right now.");
    if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err2("DEADLINE_PASSED", "Time is up.");
    if (!rt.participants.includes(from) || !rt.participants.includes(target) || from === target) return err2("INVALID_TARGET", "Nominate another player.");
    if (rt.chaosNominations[from]) return err2("DUPLICATE_SUBMISSION", "You already nominated someone.");
    rt.chaosNominations[from] = target;
  });
}
function proposeAlliance(state, proposer, members, kind, target, now) {
  return mutate(state, (s) => {
    const rt = s.runtime;
    if (!rt || rt.resolved || s.phase !== "ROUND_INTRO" && s.phase !== "CHALLENGE") return err2("WRONG_PHASE", "Alliances can be proposed during a round.");
    if (kind === "pact" || !["protect", "vote_against", "no_sabotage", "coin_offer"].includes(kind)) return err2("INVALID_INPUT", "Unknown alliance type.");
    const uniq = [...new Set(members)];
    if (uniq.length !== members.length || !uniq.includes(proposer) || uniq.length < 2 || uniq.length > 3) return err2("INVALID_INPUT", "An alliance has 2-3 distinct members including you.");
    if (!uniq.every((m) => rt.participants.includes(m))) return err2("INVALID_TARGET", "All members must be in this round.");
    if (kind === "vote_against" && (!target || uniq.includes(target) || !rt.participants.includes(target))) return err2("INVALID_TARGET", "Pick a target outside the alliance.");
    for (const m of uniq) {
      const open = s.alliances.filter((a) => (a.status === "active" || a.status === "pending") && a.members.includes(m)).length;
      if (open >= s.config.maxActiveAlliancesPerPlayer) return err2("NOT_ALLOWED", `${nameOf(s, m)} is already in too many alliances.`);
    }
    s.alliances.push({ id: `a${s.alliances.length + 1}`, kind, members: uniq, accepted: [proposer], status: "pending", origin: "declared", createdRound: rt.round, public: false, target });
    log(s, now, "alliance_proposed", "An alliance was proposed.");
  });
}
function respondAlliance(state, playerId, allianceId, accept, now) {
  return mutate(state, (s) => {
    const al = s.alliances.find((a) => a.id === allianceId);
    if (!al || al.status !== "pending" || !al.members.includes(playerId)) return err2("NOT_FOUND", "No such pending alliance.");
    if (al.accepted.includes(playerId)) return err2("DUPLICATE_SUBMISSION", "You already accepted.");
    if (!accept) {
      al.status = "declined";
      return;
    }
    al.accepted.push(playerId);
    if (al.members.every((m) => al.accepted.includes(m))) {
      al.status = "active";
      log(s, now, "alliance_formed", "A secret alliance was formed.");
    }
  });
}
function setConnection(state, playerId, status, now) {
  return mutate(state, (s) => {
    const p = s.players[playerId];
    if (!p) return err2("NOT_A_PLAYER", "Unknown player.");
    if (p.connection === "left") return err2("NOT_ALLOWED", "That player has left the match.");
    if (p.connection === status) return "noop";
    p.connection = status;
    p.disconnectedAt = status === "disconnected" ? now : null;
    log(s, now, status === "connected" ? "player_reconnected" : status === "left" ? "player_left" : "player_disconnected", `${p.name} ${status === "connected" ? "is back" : status === "left" ? "left the match" : "lost connection"}.`, [playerId]);
    advance(s, now);
  });
}

// src/engine/views.ts
function getPublicView(s) {
  const ranking = rankPlayers(s);
  const rt = s.runtime;
  const showCurrent = rt && ["ROUND_INTRO", "CHALLENGE", "RESOLUTION", "REVEAL", "SCORE_UPDATE"].includes(s.phase);
  return {
    matchId: s.matchId,
    version: s.version,
    phase: s.phase,
    phaseDeadline: s.phaseDeadline,
    round: s.round,
    totalRounds: s.totalRounds,
    players: s.playerOrder.map((id) => {
      const p = s.players[id];
      return { id, name: p.name, avatar: p.avatar, score: p.score, coins: p.coins, items: p.items, connection: p.connection, rank: ranking.indexOf(id) + 1 };
    }),
    current: showCurrent && rt ? publicRound(s, rt) : null,
    results: s.results,
    alliances: s.alliances.filter((a) => a.public && (a.status === "active" || a.status === "betrayed")).map((a) => ({ id: a.id, kind: a.kind, members: a.members, status: a.status })),
    timeline: s.timeline,
    final: s.final
  };
}
function publicRound(s, rt) {
  const def = getChallenge(rt.challengeId);
  const stage = s.phase === "CHALLENGE" ? def.stages[rt.stageIndex] : void 0;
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
      stages: def.stages.map(({ id, label, durationSec }) => ({ id, label, durationSec }))
    },
    modifiers: rt.modifiers,
    event: ev ? { id: ev.id, name: ev.name, description: ev.description, announcement: rt.eventAnnouncement } : null,
    stage: stage ? { id: stage.id, label: stage.label, index: rt.stageIndex, count: def.stages.length, deadline: rt.stageDeadline } : null,
    data: rt.setup.public,
    actors: stage && stage.actors ? stage.actors({ ...ctxLite(s, rt) }) : rt.participants,
    submitted: stage ? Object.keys(rt.subs[stage.id] ?? {}).filter((p) => rt.subMeta[stage.id]?.[p] && !rt.subMeta[stage.id]?.[p]?.auto) : [],
    flags: { ...rt.flags },
    abilitiesAllowed: rt.modifiers.includes("NO_ABILITIES") ? [] : def.allowedAbilities,
    feed: rt.feed
  };
}
function ctxLite(s, rt) {
  return {
    round: rt.round,
    stageId: "",
    players: rt.participants,
    scores: {},
    coins: {},
    setup: rt.setup,
    subs: rt.subs,
    rng: () => {
      throw new Error("rng unavailable in view");
    },
    config: s.config
  };
}
function getPrivateView(s, playerId) {
  const p = s.players[playerId];
  if (!p) return null;
  const rt = s.runtime;
  const recs = (s.playerRounds[playerId] ?? []).filter((r) => r.round >= p.objectiveSinceRound);
  const ev = evaluateObjective(p.objectiveId, recs, false, s.playerOrder.length, s.config);
  const obj = OBJECTIVES[p.objectiveId];
  const inRound = !!rt && s.phase !== "SCORE_UPDATE";
  const mySubs = {};
  if (rt) {
    for (const [stage, subs] of Object.entries(rt.subs)) if (subs[playerId] !== void 0 && !rt.subMeta[stage]?.[playerId]?.auto) mySubs[stage] = subs[playerId];
  }
  return {
    ...getPublicView(s),
    me: {
      id: playerId,
      objective: { id: obj.id, name: obj.name, description: obj.description, difficulty: obj.difficulty, reward: objectiveReward(obj.id, s.config), status: p.objectiveStatus, progress: ev.progress, target: ev.target },
      charges: { ...p.charges },
      shieldActive: p.shieldActive,
      secret: inRound && rt ? rt.setup.secret[playerId] ?? null : null,
      mySubmissions: mySubs,
      notices: rt?.notices[playerId] ?? [],
      intel: rt?.intel[playerId] ?? [],
      suggestionsReceived: (rt?.suggestions ?? []).filter((x) => x.to === playerId).map((x) => ({ from: x.from, payload: x.payload })),
      nomination: rt?.chaosNominations[playerId] ?? null,
      alliances: s.alliances.filter((a) => a.members.includes(playerId) && a.status !== "declined").map((a) => ({ id: a.id, kind: a.kind, members: a.members, status: a.status, accepted: a.accepted, target: a.target })),
      abilityUsedThisRound: !!rt?.usedAbility[playerId]
    }
  };
}

// src/server/handlers.ts
var Fail = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
  code;
};
var fail2 = (code, msg) => {
  throw new Fail(code, msg);
};
var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
var PRESENCE_GRACE_MS = 25e3;
var MAX_ACTIVE_NAME = 24;
var str = (v, max) => (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max);
var uuidLike = (v) => typeof v === "string" && v.length > 0 && v.length <= 64;
function randomCode() {
  const bytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}
async function handle(store2, userId, req, now) {
  try {
    if (!await store2.rateOk(userId)) return { ok: false, now, code: "RATE_LIMITED", error: "Too many requests. Slow down." };
    const data = await dispatch(store2, userId, req, now);
    return { ok: true, now, data };
  } catch (e) {
    if (e instanceof Fail) return { ok: false, now, code: e.code, error: e.message };
    return { ok: false, now, code: "INTERNAL", error: "Something went wrong." };
  }
}
async function dispatch(store2, userId, req, now) {
  const r = req;
  switch (req.action) {
    case "ping":
      return {};
    case "create_room": {
      const name = str(req.name, MAX_ACTIVE_NAME);
      const avatar = str(req.avatar, 32);
      if (!name || !avatar) fail2("INVALID_INPUT", "Pick a name and avatar.");
      for (let i = 0; i < 8; i++) {
        const room = { id: globalThis.crypto.randomUUID(), code: randomCode(), hostId: userId, status: "lobby", maxPlayers: DEFAULT_CONFIG.maxPlayers, matchId: null };
        if (await store2.insertRoom(room)) {
          await store2.upsertPlayer({ roomId: room.id, userId, name, avatar, joinedAt: now, lastSeen: now });
          return { roomId: room.id, code: room.code };
        }
      }
      return fail2("INTERNAL", "Could not allocate a room code.");
    }
    case "join_room": {
      const code = str(req.code, 5).toUpperCase();
      const name = str(req.name, MAX_ACTIVE_NAME);
      const avatar = str(req.avatar, 32);
      if (!/^[A-Z0-9]{5}$/.test(code)) fail2("INVALID_INPUT", "Room codes are 5 letters/numbers.");
      if (!name || !avatar) fail2("INVALID_INPUT", "Pick a name and avatar.");
      const room = await store2.getRoomByCode(code);
      if (!room || room.status === "closed") return fail2("NOT_FOUND", "No room with that code.");
      const players = await store2.listPlayers(room.id);
      const existing = players.find((p) => p.userId === userId);
      if (existing) {
        await store2.touchPlayer(room.id, userId, now);
        return { roomId: room.id, code: room.code, rejoined: true };
      }
      if (room.status !== "lobby") fail2("ROOM_STARTED", "That match has already started.");
      if (players.length >= room.maxPlayers) fail2("ROOM_FULL", "That room is full.");
      if (players.some((p) => p.name.toLowerCase() === name.toLowerCase())) fail2("NAME_TAKEN", "That name is taken in this room.");
      await store2.upsertPlayer({ roomId: room.id, userId, name, avatar, joinedAt: now, lastSeen: now });
      return { roomId: room.id, code: room.code };
    }
    case "leave_room": {
      const { room, players } = await member(store2, userId, r.roomId);
      if (room.status === "lobby" || room.status === "finished") {
        await store2.removePlayer(room.id, userId);
        const rest = players.filter((p) => p.userId !== userId).sort((a, b) => a.joinedAt - b.joinedAt);
        if (rest.length === 0) await store2.deleteRoom(room.id);
        else if (room.hostId === userId) await store2.updateRoom(room.id, { hostId: rest[0].userId });
        return {};
      }
      if (room.matchId) await mutateMatch(store2, room, now, (s) => setConnection(s, userId, "left", now));
      return {};
    }
    case "heartbeat": {
      const { room } = await member(store2, userId, r.roomId);
      await store2.touchPlayer(room.id, userId, now);
      if (room.status === "playing" && room.matchId) await presence(store2, room, now);
      return {};
    }
    case "start_match": {
      const { room, players } = await member(store2, userId, r.roomId);
      if (room.hostId !== userId) fail2("NOT_HOST", "Only the host can start the match.");
      if (room.status !== "lobby") fail2("WRONG_STATE", "The match is already running.");
      if (players.length < DEFAULT_CONFIG.minPlayers) fail2("NOT_ENOUGH_PLAYERS", "You need at least 2 players.");
      const ordered = [...players].sort((a, b) => a.joinedAt - b.joinedAt);
      const out = createMatch({ matchId: room.id, seed: generateSeed(), players: ordered.map((p) => ({ id: p.userId, name: p.name, avatar: p.avatar })), now });
      if (!out.ok) return fail2("INVALID_INPUT", out.error.message);
      const matchId = await store2.insertMatch(room.id, out.state);
      await store2.updateRoom(room.id, { status: "playing", matchId });
      await publish(store2, { ...room, matchId }, matchId, out.state, now);
      return { matchId };
    }
    case "advance": {
      const { room } = await member(store2, userId, r.roomId);
      if (room.status !== "playing" || !room.matchId) return {};
      await presence(store2, room, now);
      return {};
    }
    case "submit":
      return act(store2, userId, r.roomId, now, (s) => submitAction(s, { playerId: userId, stageId: String(r.stageId), payload: r.payload, key: typeof r.key === "string" ? r.key.slice(0, 64) : void 0 }, now));
    case "ability":
      return act(store2, userId, r.roomId, now, (s) => useAbilityAction(s, userId, r.ability, r.target === null ? null : uuidLike(r.target) ? r.target : null, now));
    case "suggest":
      return act(store2, userId, r.roomId, now, (s) => suggestDecision(s, userId, String(r.to), r.payload, now));
    case "nominate":
      return act(store2, userId, r.roomId, now, (s) => nominate(s, userId, String(r.target), now));
    case "propose_alliance":
      return act(store2, userId, r.roomId, now, (s) => proposeAlliance(s, userId, Array.isArray(r.members) ? r.members.map(String) : [], r.kind, typeof r.target === "string" ? r.target : void 0, now));
    case "respond_alliance":
      return act(store2, userId, r.roomId, now, (s) => respondAlliance(s, userId, String(r.allianceId), r.accept === true, now));
    case "rematch": {
      const { room } = await member(store2, userId, r.roomId);
      if (room.hostId !== userId) fail2("NOT_HOST", "Only the host can start a rematch.");
      if (!room.matchId || room.status !== "finished" && room.status !== "playing") fail2("WRONG_STATE", "The match is not finished.");
      const m = await store2.getMatch(room.matchId);
      if (!m || m.state.phase !== "RESULTS") return fail2("WRONG_STATE", "The match is not finished.");
      const players = await store2.listPlayers(room.id);
      for (const p of players) if (m.state.players[p.userId]?.connection === "left") await store2.removePlayer(room.id, p.userId);
      await store2.updateRoom(room.id, { status: "lobby", matchId: null });
      return {};
    }
    default:
      return fail2("INVALID_INPUT", "Unknown action.");
  }
}
async function member(store2, userId, roomId) {
  if (!uuidLike(roomId)) return fail2("INVALID_INPUT", "Missing room.");
  const room = await store2.getRoom(roomId);
  if (!room) return fail2("NOT_FOUND", "Room not found.");
  const players = await store2.listPlayers(roomId);
  if (!players.some((p) => p.userId === userId)) return fail2("NOT_A_MEMBER", "You are not in this room.");
  return { room, players };
}
async function act(store2, userId, roomId, now, fn) {
  const { room } = await member(store2, userId, roomId);
  if (room.status !== "playing" || !room.matchId) return fail2("WRONG_STATE", "No match is running.");
  const res = await mutateMatch(store2, room, now, fn);
  if (!res.ok) return fail2(res.error.code, res.error.message);
  return {};
}
async function mutateMatch(store2, room, now, fn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const m = await store2.getMatch(room.matchId);
    if (!m) return fail2("NOT_FOUND", "Match not found.");
    const out = fn(m.state);
    if (!out.ok || out.noop) return out;
    if (await store2.saveMatch(m.id, m.version, out.state)) {
      await publish(store2, room, m.id, out.state, now);
      return out;
    }
  }
  return fail2("CONFLICT", "The game is busy, try again.");
}
async function presence(store2, room, now) {
  const seen = new Map((await store2.listPlayers(room.id)).map((p) => [p.userId, p.lastSeen]));
  await mutateMatch(store2, room, now, (s) => {
    let cur = s;
    let changed = false;
    for (const id of s.playerOrder) {
      const p = cur.players[id];
      if (!p || p.connection === "left") continue;
      const fresh = now - (seen.get(id) ?? 0) < PRESENCE_GRACE_MS;
      const want = fresh ? "connected" : "disconnected";
      if (p.connection !== want && (want === "disconnected" || p.connection === "disconnected")) {
        const o = setConnection(cur, id, want, now);
        if (o.ok && !o.noop) {
          cur = o.state;
          changed = true;
        }
      }
    }
    const t = tick(cur, now);
    if (t.ok && !t.noop) return t;
    if (changed) return { ok: true, state: cur, events: [] };
    return { ok: true, state: cur, events: [], noop: true };
  });
}
async function publish(store2, room, matchId, state, now) {
  const rows = state.playerOrder.map((id) => ({ userId: id, version: state.version, view: getPrivateView(state, id), serverNow: now }));
  await store2.writeViews(matchId, rows);
  if (state.phase === "RESULTS" && room.status === "playing") {
    await store2.updateRoom(room.id, { status: "finished" });
    room.status = "finished";
    const f = state.final;
    if (f) {
      await store2.writeHistory(
        f.ranking.map((r) => ({
          matchId,
          userId: r.playerId,
          name: state.players[r.playerId]?.name ?? "?",
          rank: r.rank,
          score: r.score,
          coins: r.coins,
          total: r.total,
          objective: r.objectiveId,
          objectiveCompleted: r.objectiveCompleted,
          won: f.winners.includes(r.playerId),
          playerCount: state.playerOrder.length
        }))
      );
    }
  }
}

// src/server/supabaseStore.ts
var iso = (ms2) => new Date(ms2).toISOString();
var ms = (s) => new Date(s).getTime();
var must = (r) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};
var roomOf = (r) => ({ id: r.id, code: r.code, hostId: r.host_id, status: r.status, maxPlayers: r.max_players, matchId: r.match_id });
var playerOf = (p) => ({ roomId: p.room_id, userId: p.user_id, name: p.name, avatar: p.avatar, joinedAt: ms(p.joined_at), lastSeen: ms(p.last_seen) });
function makeStore(admin2) {
  return {
    async rateOk(userId) {
      const { data, error } = await admin2.rpc("check_rate", { p_user: userId, p_max: 60, p_window_secs: 10 });
      if (error) throw new Error(error.message);
      return data === true;
    },
    async getRoom(id) {
      const r = must(await admin2.from("rooms").select("*").eq("id", id).maybeSingle());
      return r ? roomOf(r) : null;
    },
    async getRoomByCode(code) {
      const r = must(await admin2.from("rooms").select("*").eq("code", code).maybeSingle());
      return r ? roomOf(r) : null;
    },
    async insertRoom(room) {
      const { error } = await admin2.from("rooms").insert({ id: room.id, code: room.code, host_id: room.hostId, status: room.status, max_players: room.maxPlayers, match_id: room.matchId });
      if (error) {
        if (error.code === "23505") return false;
        throw new Error(error.message);
      }
      return true;
    },
    async updateRoom(id, patch) {
      const row = { updated_at: iso(Date.now()) };
      if (patch.hostId !== void 0) row.host_id = patch.hostId;
      if (patch.status !== void 0) row.status = patch.status;
      if (patch.matchId !== void 0) row.match_id = patch.matchId;
      must(await admin2.from("rooms").update(row).eq("id", id));
    },
    async listPlayers(roomId) {
      return must(await admin2.from("room_players").select("*").eq("room_id", roomId)).map(playerOf);
    },
    async upsertPlayer(p) {
      must(await admin2.from("room_players").upsert({ room_id: p.roomId, user_id: p.userId, name: p.name, avatar: p.avatar, joined_at: iso(p.joinedAt), last_seen: iso(p.lastSeen) }));
    },
    async removePlayer(roomId, userId) {
      must(await admin2.from("room_players").delete().eq("room_id", roomId).eq("user_id", userId));
    },
    async touchPlayer(roomId, userId, now) {
      must(await admin2.from("room_players").update({ last_seen: iso(now) }).eq("room_id", roomId).eq("user_id", userId));
    },
    async deleteRoom(id) {
      must(await admin2.from("rooms").delete().eq("id", id));
    },
    async getMatch(id) {
      const m = must(await admin2.from("matches").select("id, room_id, state, version").eq("id", id).maybeSingle());
      return m ? { id: m.id, roomId: m.room_id, state: m.state, version: m.version } : null;
    },
    async insertMatch(roomId, state) {
      const m = must(await admin2.from("matches").insert({ room_id: roomId, state, version: state.version, phase: state.phase, phase_deadline: state.phaseDeadline ? iso(state.phaseDeadline) : null }).select("id").single());
      return m.id;
    },
    async saveMatch(id, expected, state) {
      const { data, error } = await admin2.from("matches").update({ state, version: state.version, phase: state.phase, phase_deadline: state.phaseDeadline ? iso(state.phaseDeadline) : null, updated_at: iso(Date.now()), completed_at: state.phase === "RESULTS" ? iso(Date.now()) : null }).eq("id", id).eq("version", expected).select("id");
      if (error) throw new Error(error.message);
      return (data ?? []).length === 1;
    },
    async writeViews(matchId, rows) {
      must(await admin2.from("player_views").upsert(rows.map((r) => ({ match_id: matchId, user_id: r.userId, version: r.version, view: r.view, server_now: r.serverNow, updated_at: iso(Date.now()) }))));
    },
    async writeHistory(rows) {
      must(await admin2.from("match_history").upsert(rows.map((r) => ({ match_id: r.matchId, user_id: r.userId, name: r.name, rank: r.rank, score: r.score, coins: r.coins, total: r.total, objective: r.objective, objective_completed: r.objectiveCompleted, won: r.won, player_count: r.playerCount }))));
    }
  };
}

// server-src-game.ts
var url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
var key = process.env.SUPABASE_SERVICE_ROLE_KEY;
var admin = url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
var store = admin ? makeStore(admin) : null;
var reply = (res, status, body) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json(body);
};
async function handler(req, res) {
  if (req.method !== "POST") return reply(res, 405, { ok: false, error: "POST only", code: "METHOD" });
  if (!admin || !store) return reply(res, 503, { ok: false, error: "Game server is not configured.", code: "NOT_CONFIGURED", now: Date.now() });
  const token = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth, error } = await admin.auth.getUser(token);
  if (error || !auth.user) return reply(res, 401, { ok: false, error: "Not signed in.", code: "UNAUTHENTICATED", now: Date.now() });
  const body = req.body;
  if (typeof body !== "object" || body === null || typeof body.action !== "string") return reply(res, 400, { ok: false, error: "Missing action.", code: "INVALID_INPUT", now: Date.now() });
  if (JSON.stringify(body).length > 8e3) return reply(res, 413, { ok: false, error: "Request too large.", code: "TOO_LARGE", now: Date.now() });
  try {
    return reply(res, 200, await handle(store, auth.user.id, body, Date.now()));
  } catch {
    return reply(res, 500, { ok: false, error: "Server error.", code: "INTERNAL", now: Date.now() });
  }
}
export {
  handler as default
};
