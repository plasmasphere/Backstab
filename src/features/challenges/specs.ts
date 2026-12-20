import type { PlayerId } from '../../types';

/**
 * Decision specs: a declarative description of what a player may submit in a
 * given challenge stage. The UI renders them generically, and tests feed the
 * auto-filled values straight into the engine to prove every spec yields a
 * payload the server accepts. The engine remains the only authority: specs
 * only guide the UI and never replace server-side validation.
 */

export type Val = string | number | boolean | null;

export interface ChoiceOption {
  value: Val;
  label: string;
  hint?: string;
  avatar?: string;
  tone?: 'default' | 'danger' | 'good';
}

export type FieldSpec =
  | { kind: 'choice'; key: string; label: string; options: ChoiceOption[]; layout?: 'binary' | 'list' | 'players' | 'grid' }
  | { kind: 'number'; key: string; label: string; min: number; max: number; unit?: string }
  | { kind: 'text'; key: string; label: string; maxLength: number; placeholder?: string }
  | { kind: 'alloc'; key: string; label: string; total: number; slots: string[] };

export interface DecisionSpec {
  fields: FieldSpec[];
  submitLabel: string;
  note?: string;
}

export type SpecResult =
  | { status: 'decide'; spec: DecisionSpec }
  | { status: 'wait'; message: string };

export interface PlayerLite {
  id: PlayerId;
  name: string;
  avatar: string;
  coins: number;
}

export interface SpecInput {
  challengeId: string;
  stageId: string;
  me: PlayerId;
  players: PlayerLite[];
  /** Participants in this round. */
  participants: PlayerId[];
  actors: PlayerId[];
  /** Public challenge data (PublicRoundView.data). */
  data: any;
  /** My dealt secret (PrivateView.me.secret). */
  secret: any;
  /** My earlier submissions by stage id. */
  mySubs: Record<string, any>;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const others = (i: SpecInput): PlayerLite[] => i.players.filter((p) => p.id !== i.me && i.participants.includes(p.id));
const playerOptions = (list: PlayerLite[]): ChoiceOption[] => list.map((p) => ({ value: p.id, label: p.name, avatar: p.avatar }));
const nameOf = (i: SpecInput, id: PlayerId): string => i.players.find((p) => p.id === id)?.name ?? id;
const myCoins = (i: SpecInput): number => i.players.find((p) => p.id === i.me)?.coins ?? 0;

const decide = (spec: DecisionSpec): SpecResult => ({ status: 'decide', spec });
const wait = (message: string): SpecResult => ({ status: 'wait', message });

function range(lo: number, hi: number): number[] {
  return Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
}

function fakeSpec(i: SpecInput, noun: string): SpecResult {
  if (i.stageId === 'write') {
    return decide({
      fields: [{ kind: 'text', key: 'text', label: `Write a believable fake ${noun}`, maxLength: 60, placeholder: 'Make it sound real…' }],
      submitLabel: 'Submit my fake',
      note: 'If anyone picks yours, you score. Matching the real answer just merges with it.',
    });
  }
  const own = typeof i.mySubs.write?.text === 'string' ? norm(i.mySubs.write.text) : null;
  const opts = ((i.data?.options ?? []) as Array<{ id: string; text: string }>).filter((o) => own === null || norm(o.text) !== own);
  return decide({
    fields: [{ kind: 'choice', key: 'optionId', label: 'Which one is the real answer?', layout: 'list', options: opts.map((o) => ({ value: o.id, label: o.text })) }],
    submitLabel: 'Lock in my vote',
    note: own !== null ? 'Your own answer is hidden — you cannot vote for it.' : undefined,
  });
}

const PICK_PLAYER = (i: SpecInput, key: string, label: string): FieldSpec => ({ kind: 'choice', key, label, layout: 'players', options: playerOptions(others(i)) });

export function specFor(i: SpecInput): SpecResult {
  if (!i.actors.includes(i.me)) {
    return wait(i.actors.length ? 'Not your move in this stage — waiting on the others.' : 'Waiting…');
  }
  switch (i.challengeId) {
    case 'fake-expert':
      return fakeSpec(i, 'answer');
    case 'fake-definition':
      return fakeSpec(i, 'definition');

    case 'poker-face':
      if (i.stageId === 'claim') {
        return decide({
          fields: [{ kind: 'choice', key: 'claim', label: 'Claim your card is…', layout: 'binary', options: [{ value: 'HIGH', label: 'HIGH (6–10)' }, { value: 'LOW', label: 'LOW (1–5)' }] }],
          submitLabel: 'Make my claim',
          note: `Your secret card: ${i.secret?.card ?? '?'}. You may lie.`,
        });
      }
      return decide({
        fields: [{ kind: 'choice', key: 'target', label: 'Call out a liar?', layout: 'players', options: [{ value: null, label: 'Pass — nobody', avatar: '🤐' }, ...playerOptions(others(i))] }],
        submitLabel: 'Confirm',
        note: 'Wrong accusations cost you.',
      });

    case 'the-bazaar':
      if (i.stageId === 'claim') {
        return decide({
          fields: [{ kind: 'number', key: 'value', label: 'Advertised value', min: 1, max: 10 }],
          submitLabel: 'Advertise',
          note: `Your treasure is truly worth ${i.secret?.value ?? '?'}.`,
        });
      }
      return decide({
        fields: [{ kind: 'choice', key: 'seller', label: 'Buy a treasure?', layout: 'players', options: [{ value: null, label: 'Buy nothing', avatar: '🚫' }, ...others(i).map((p) => ({ value: p.id, label: p.name, avatar: p.avatar, hint: `advertises ${i.data?.claims?.[p.id] ?? '?'}` }))] }],
        submitLabel: 'Confirm',
      });

    case 'read-your-friends': {
      const opts = (i.data?.options ?? []) as string[];
      const target = i.secret?.target as PlayerId | undefined;
      const choices: ChoiceOption[] = opts.map((t, k) => ({ value: k, label: t }));
      return decide({
        fields: [
          { kind: 'choice', key: 'choice', label: `${i.data?.prompt ?? 'Pick one'} — your pick`, layout: 'list', options: choices },
          { kind: 'choice', key: 'prediction', label: `What will ${target ? nameOf(i, target) : 'your friend'} pick?`, layout: 'list', options: choices },
        ],
        submitLabel: 'Lock in',
      });
    }
    case 'majority-rules': {
      const opts = (i.data?.options ?? []) as string[];
      const choices: ChoiceOption[] = opts.map((t, k) => ({ value: k, label: t }));
      return decide({
        fields: [
          { kind: 'choice', key: 'choice', label: `${i.data?.prompt ?? 'Pick one'} — your pick`, layout: 'list', options: choices },
          { kind: 'choice', key: 'guess', label: 'Which will be most popular?', layout: 'list', options: choices },
        ],
        submitLabel: 'Lock in',
      });
    }
    case 'coin-oracle': {
      const n = Number(i.data?.coins ?? 0);
      return decide({
        fields: [{ kind: 'number', key: 'heads', label: `How many of the ${n} coins land heads?`, min: 0, max: n }],
        submitLabel: 'Predict',
      });
    }
    case 'mind-meld': {
      const words = (i.data?.words ?? []) as string[];
      const group = ((i.data?.groups ?? []) as PlayerId[][]).find((g) => g.includes(i.me));
      const mates = group ? group.filter((p) => p !== i.me).map((p) => nameOf(i, p)).join(' & ') : '';
      return decide({
        fields: [{ kind: 'choice', key: 'pick', label: 'Pick a word', layout: 'grid', options: words.map((w, k) => ({ value: k, label: w })) }],
        submitLabel: 'Lock in',
        note: mates ? `Match with ${mates}.` : 'You have no group this round.',
      });
    }

    case 'the-deal': {
      const groups = (i.data?.groups ?? []) as PlayerId[][];
      const g = groups.find((x) => x.includes(i.me));
      if (!g) return wait('You get a bye this round (+1).');
      if (i.stageId === 'propose') {
        const other = g[1] as PlayerId;
        return decide({
          fields: [{ kind: 'number', key: 'offer', label: `Points to offer ${nameOf(i, other)} (out of ${i.data?.pot ?? 6})`, min: 0, max: Number(i.data?.pot ?? 6) }],
          submitLabel: 'Make the offer',
          note: 'If they refuse, you both get nothing.',
        });
      }
      const offer = i.data?.offers?.[i.me]?.offer;
      const from = i.data?.offers?.[i.me]?.proposer as PlayerId | undefined;
      return decide({
        fields: [{ kind: 'choice', key: 'accept', label: `${from ? nameOf(i, from) : 'They'} offers you ${offer ?? '?'} of ${i.data?.pot ?? 6}`, layout: 'binary', options: [{ value: true, label: 'Accept', tone: 'good' }, { value: false, label: 'Reject', tone: 'danger' }] }],
        submitLabel: 'Decide',
      });
    }
    case 'the-pact': {
      return decide({
        fields: [
          { kind: 'choice', key: 'partner', label: 'Name a partner', layout: 'players', options: [{ value: null, label: 'Go it alone', avatar: '🐺' }, ...playerOptions(others(i))] },
          { kind: 'choice', key: 'honor', label: 'Honour the pact — or break it?', layout: 'binary', options: [{ value: true, label: 'Honour', tone: 'good' }, { value: false, label: 'Break it', tone: 'danger' }] },
        ],
        submitLabel: 'Seal it',
        note: 'A pact only forms if you pick each other.',
      });
    }
    case 'split-the-pot':
      return decide({
        fields: [{ kind: 'number', key: 'claim', label: `Claim from the pot (${i.data?.pot ?? '?'} available)`, min: 0, max: 8 }],
        submitLabel: 'Claim',
        note: 'If everyone claims too much, the greediest lose.',
      });
    case 'gift-economy':
      return decide({
        fields: [{ kind: 'choice', key: 'to', label: 'Give a coin to…', layout: 'players', options: [{ value: null, label: 'Nobody', avatar: '🤐' }, ...(myCoins(i) >= 1 ? playerOptions(others(i)) : [])] }],
        submitLabel: 'Give',
        note: myCoins(i) >= 1 ? undefined : 'You have no coins to give.',
      });

    case 'double-or-nothing': {
      const max = Math.min(3, myCoins(i));
      return decide({
        fields: [{ kind: 'number', key: 'wager', label: 'Coins to wager', min: 0, max, unit: 'coins' }],
        submitLabel: 'Wager',
        note: `You have ${myCoins(i)} coins.`,
      });
    }
    case 'high-stakes':
      return decide({
        fields: [{ kind: 'choice', key: 'tier', label: 'How brave are you?', layout: 'list', options: [
          { value: 'SAFE', label: 'SAFE', hint: '+1 guaranteed' },
          { value: 'MEDIUM', label: 'MEDIUM', hint: '60%: +3 / else −1' },
          { value: 'HIGH', label: 'HIGH', hint: '30%: +6 / else −2', tone: 'danger' },
        ] }],
        submitLabel: 'Commit',
      });
    case 'the-vault':
      return decide({
        fields: [{ kind: 'choice', key: 'open', label: 'The vault…', layout: 'binary', options: [{ value: true, label: 'OPEN it', tone: 'danger' }, { value: false, label: 'PASS (+1)', tone: 'good' }] }],
        submitLabel: 'Decide',
      });
    case 'the-lottery': {
      const max = Math.min(3, myCoins(i));
      return decide({
        fields: [{ kind: 'number', key: 'tickets', label: 'Tickets to buy (1 coin each)', min: 0, max, unit: 'tickets' }],
        submitLabel: 'Buy',
        note: `You have ${myCoins(i)} coins.`,
      });
    }

    case 'common-enemy':
      return decide({ fields: [PICK_PLAYER(i, 'target', 'Who takes the fall?')], submitLabel: 'Cast vote' });
    case 'most-trusted':
      return decide({ fields: [PICK_PLAYER(i, 'target', 'Who do you trust most?')], submitLabel: 'Cast vote' });
    case 'exile': {
      const leader = i.data?.leader as PlayerId | undefined;
      const isLeader = leader === i.me;
      return decide({
        fields: [{ kind: 'choice', key: 'exile', label: `Exile ${leader ? nameOf(i, leader) : 'the leader'}?`, layout: 'binary', options: ([{ value: true, label: 'YES — exile', tone: 'danger' }, { value: false, label: 'NO — spare', tone: 'good' }] as ChoiceOption[]).filter((o) => !(isLeader && o.value === true)) }],
        submitLabel: 'Vote',
        note: isLeader ? 'You are the leader; you can only vote to spare yourself.' : undefined,
      });
    }
    case 'spotlight':
      return decide({
        fields: [
          { kind: 'choice', key: 'reward', label: 'Who deserves the reward?', layout: 'players', options: playerOptions(i.players.filter((p) => i.participants.includes(p.id))) },
          { kind: 'choice', key: 'burden', label: 'Who carries the burden?', layout: 'players', options: playerOptions(i.players.filter((p) => i.participants.includes(p.id))) },
        ],
        submitLabel: 'Submit',
        note: 'The two must be different players. You may pick yourself.',
      });

    case 'prisoners-dilemma': {
      const g = ((i.data?.groups ?? []) as PlayerId[][]).find((x) => x.includes(i.me));
      const partner = g?.find((p) => p !== i.me);
      return decide({
        fields: [{ kind: 'choice', key: 'choice', label: partner ? `You and ${nameOf(i, partner)}…` : 'Your choice', layout: 'binary', options: [{ value: 'TRUST', label: 'TRUST', tone: 'good' }, { value: 'BETRAY', label: 'BETRAY', tone: 'danger' }] }],
        submitLabel: 'Decide',
      });
    }
    case 'stag-hunt':
      return decide({
        fields: [{ kind: 'choice', key: 'hunt', label: `Stag needs ${i.data?.threshold ?? '?'} hunters`, layout: 'binary', options: [{ value: 'STAG', label: 'Hunt STAG' }, { value: 'HARE', label: 'Take a HARE' }] }],
        submitLabel: 'Commit',
      });
    case 'resource-grab':
      return decide({
        fields: [{ kind: 'alloc', key: 'alloc', label: 'Deploy up to 6 troops', total: 6, slots: ['North', 'Centre', 'South'] }],
        submitLabel: 'Deploy',
      });
    case 'sealed-auction': {
      const c = myCoins(i);
      return decide({
        fields: [{ kind: 'number', key: 'bid', label: 'Sealed bid', min: 0, max: c, unit: 'coins' }],
        submitLabel: 'Bid',
        note: `You have ${c} coins.`,
      });
    }
    default:
      return wait('Unknown challenge.');
  }
}

/* ---------------- helpers shared by the UI and tests ---------------- */

export function initialValues(spec: DecisionSpec): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  for (const f of spec.fields) {
    if (f.kind === 'number') v[f.key] = f.min;
    else if (f.kind === 'text') v[f.key] = '';
    else if (f.kind === 'alloc') v[f.key] = f.slots.map(() => 0);
    else if (f.options.length === 1) v[f.key] = f.options[0]?.value;
  }
  return v;
}

export function isComplete(spec: DecisionSpec, v: Record<string, unknown>): boolean {
  return spec.fields.every((f) => {
    const x = v[f.key];
    if (f.kind === 'choice') return f.options.some((o) => o.value === x);
    if (f.kind === 'number') return typeof x === 'number' && Number.isInteger(x) && x >= f.min && x <= f.max;
    if (f.kind === 'text') return typeof x === 'string' && x.trim().length >= 1 && x.length <= f.maxLength;
    return Array.isArray(x) && x.length === f.slots.length && (x as number[]).every((n) => Number.isInteger(n) && n >= 0) && (x as number[]).reduce((a, b) => a + b, 0) <= f.total;
  });
}

/** Deterministic valid answer for every field (tests, "quick pick"). */
export function autoFill(spec: DecisionSpec, pick = 0): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  for (const f of spec.fields) {
    if (f.kind === 'choice') v[f.key] = (f.options[pick % Math.max(1, f.options.length)] ?? f.options[0])?.value;
    else if (f.kind === 'number') v[f.key] = Math.min(f.max, f.min + (pick % (f.max - f.min + 1)));
    else if (f.kind === 'text') v[f.key] = `Plausible ${pick}`;
    else v[f.key] = f.slots.map((_, k) => (k === 0 ? f.total : 0));
  }
  return v;
}

/** Pick two distinct players for spotlight in autoFill: patch afterwards. */
export function fixDistinct(spec: DecisionSpec, v: Record<string, unknown>): Record<string, unknown> {
  const out = { ...v };
  const choices = spec.fields.filter((f): f is Extract<FieldSpec, { kind: 'choice' }> => f.kind === 'choice' && f.layout === 'players');
  if (choices.length === 2 && choices[0] && choices[1] && choices[0].key === 'reward') {
    const alt = choices[1].options.find((o) => o.value !== out[choices[0]!.key]);
    if (alt) out[choices[1].key] = alt.value;
  }
  return out;
}

export { range };
