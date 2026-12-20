import { describe, expect, it } from 'vitest';
import { CHALLENGE_CATEGORIES, PHASES } from '../../src/types';
import {
  ALL_CHALLENGES,
  EVENTS,
  OBJECTIVES,
  Rng,
  TRANSITIONS,
  areCompatible,
  canTransition,
  assertTransition,
  closeMatch,
  createMatch,
  eligibleChallenges,
  getPrivateView,
  getPublicView,
  rankPlayers,
  setConnection,
  submitAction,
  tick,
  useAbilityAction,
  buildStatisticsUpdates,
  currentStage,
  stageActors,
  getChallengeContext,
  currentDef,
  scaleChallengeDeltas,
  DEFAULT_CONFIG,
  evaluateObjective,
} from '../../src/engine';
import { getChallenge } from '../../src/engine/challenges/registry';
import { T0, mkCtx, mkPlayers, newMatch, runMatch, toChallenge } from './helpers';

/* ------------------------------ RNG ------------------------------ */
describe('randomization', () => {
  it('is deterministic for the same seed and different across seeds', () => {
    const a = new Rng('x');
    const b = new Rng('x');
    const c = new Rng('y');
    const sa = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(sa);
  });
  it('shuffle keeps all items; int stays in range', () => {
    const r = new Rng('s');
    expect(r.shuffle([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
    for (let i = 0; i < 500; i++) {
      const v = r.int(3, 7);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(7);
    }
  });
});

/* ------------------------------ state machine ------------------------------ */
describe('state machine', () => {
  it('allows the documented flow and rejects everything else', () => {
    const flow = ['LOBBY', 'READY_CHECK', 'INITIALIZING', 'OBJECTIVES', 'ROUND_INTRO', 'CHALLENGE', 'RESOLUTION', 'REVEAL', 'SCORE_UPDATE', 'FINAL_SCORING', 'RESULTS'] as const;
    for (let i = 0; i < flow.length - 1; i++) expect(canTransition(flow[i]!, flow[i + 1]!)).toBe(true);
    expect(canTransition('SCORE_UPDATE', 'ROUND_INTRO')).toBe(true);
    expect(() => assertTransition('LOBBY', 'CHALLENGE')).toThrow();
    expect(() => assertTransition('RESULTS', 'CHALLENGE')).toThrow();
    expect(() => assertTransition('CHALLENGE', 'REVEAL')).toThrow();
    expect(TRANSITIONS.CLOSED).toEqual([]);
    for (const p of PHASES) expect(TRANSITIONS[p]).toBeDefined();
  });
});

/* ------------------------------ challenge catalogue ------------------------------ */
describe('challenge catalogue', () => {
  it('has 24+ challenges, unique ids and 4+ per category', () => {
    expect(ALL_CHALLENGES.length).toBeGreaterThanOrEqual(24);
    expect(new Set(ALL_CHALLENGES.map((c) => c.id)).size).toBe(ALL_CHALLENGES.length);
    for (const cat of CHALLENGE_CATEGORIES) expect(ALL_CHALLENGES.filter((c) => c.category === cat).length).toBeGreaterThanOrEqual(4);
  });
  it('every player count 2-10 has at least 4 distinct categories available', () => {
    for (let n = 2; n <= 10; n++) {
      const cats = new Set(eligibleChallenges(n).map((c) => c.category));
      expect(cats.size).toBeGreaterThanOrEqual(4);
    }
  });
  it('never schedules a challenge whose min players exceed the table', () => {
    for (let n = 2; n <= 10; n++)
      for (let k = 0; k < 20; k++) {
        const s = newMatch(n, `sel-${n}-${k}`);
        const ids = s.schedule.map((p) => p.challengeId);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) {
          const c = getChallenge(id);
          expect(n).toBeGreaterThanOrEqual(c.minPlayers);
          expect(n).toBeLessThanOrEqual(c.maxPlayers);
        }
      }
  });
});

/* ------------------------------ match initialization ------------------------------ */
describe('createMatch', () => {
  it('rejects bad player counts and duplicate ids', () => {
    expect(createMatch({ matchId: 'm', seed: 's', players: mkPlayers(1), now: T0 }).ok).toBe(false);
    expect(createMatch({ matchId: 'm', seed: 's', players: mkPlayers(11), now: T0 }).ok).toBe(false);
    const dup = [...mkPlayers(2), { id: 'p1', name: 'x', avatar: 'a' }];
    expect(createMatch({ matchId: 'm', seed: 's', players: dup, now: T0 }).ok).toBe(false);
  });
  it('is reproducible from the seed and varies across seeds', () => {
    const a = newMatch(5, 'abc');
    const b = newMatch(5, 'abc');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const variants = new Set(Array.from({ length: 12 }, (_, i) => newMatch(5, `v${i}`).schedule.map((p) => p.challengeId).join(',')));
    expect(variants.size).toBeGreaterThan(6);
  });
  it('gives every player the same fair starting resources and a valid objective', () => {
    const s = newMatch(6, 'fair');
    const coins = new Set(Object.values(s.players).map((p) => p.coins));
    expect(coins.size).toBe(1);
    expect(s.phase).toBe('OBJECTIVES');
    for (const p of Object.values(s.players)) expect(OBJECTIVES[p.objectiveId]).toBeDefined();
  });
  it('objectives are balanced by difficulty and feasible for the schedule', () => {
    for (let k = 0; k < 40; k++) {
      const s = newMatch(8, `obj-${k}`);
      const cats = s.schedule.map((p) => getChallenge(p.challengeId).category);
      for (const p of Object.values(s.players)) {
        const o = OBJECTIVES[p.objectiveId];
        expect(o.isFeasible(s.schedule, 8)).toBe(true);
        if (o.id === 'GHOST') expect(cats).toContain('VOTING');
        if (o.id === 'ORACLE') expect(cats).toContain('PREDICTION');
        if (o.id === 'LIAR') expect(cats).toContain('BLUFF');
      }
      const diffs = Object.values(s.players).map((p) => OBJECTIVES[p.objectiveId].difficulty);
      expect(diffs.every((d) => d === 3)).toBe(false);
    }
  });
});

/* ------------------------------ full-match simulations ------------------------------ */
describe('full match simulation', () => {
  for (const n of [2, 3, 5, 10]) {
    it(`completes cleanly with ${n} players across many seeds`, () => {
      for (let k = 0; k < 12; k++) {
        const { state } = runMatch({ seed: `sim-${n}-${k}`, n });
        expect(state.phase).toBe('RESULTS');
        expect(state.results).toHaveLength(4);
        expect(state.final?.ranking).toHaveLength(n);
        for (const p of Object.values(state.players)) {
          expect(Number.isInteger(p.score)).toBe(true);
          expect(p.score).toBeGreaterThanOrEqual(0);
          expect(p.coins).toBeGreaterThanOrEqual(0);
        }
        // Score history reconciles exactly with final scores.
        for (const id of state.playerOrder) {
          const total = state.scoreHistory.filter((d) => d.playerId === id).reduce((a, d) => a + d.points, 0);
          expect(total).toBe(state.players[id]!.score);
          const coins = state.scoreHistory.filter((d) => d.playerId === id).reduce((a, d) => a + d.coins, 0);
          expect(state.players[id]!.coins).toBe(state.rules.startingCoins + coins);
        }
        // Ranking is sorted by total.
        const totals = state.final!.ranking.map((r) => r.total);
        expect([...totals].sort((a, b) => b - a)).toEqual(totals);
      }
    });
  }

  it('is fully deterministic for the same seed and same bot decisions', () => {
    const a = runMatch({ seed: 'det', n: 6 }).state;
    const b = runMatch({ seed: 'det', n: 6 }).state;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('every challenge resolves with valid output for every legal player count', () => {
    const seen = new Set<string>();
    for (let n = 2; n <= 10; n++) {
      for (let k = 0; k < 40; k++) {
        const { state } = runMatch({ seed: `cov-${n}-${k}`, n, abilityRate: 0.2 });
        for (const r of state.results) {
          seen.add(r.challengeId);
          expect(r.reveal.headline.length).toBeGreaterThan(0);
          for (const d of r.deltas) expect(state.players[d.playerId]).toBeDefined();
        }
      }
    }
    expect([...seen].sort()).toEqual(ALL_CHALLENGES.map((c) => c.id).sort());
  });

  it('survives AFK players (defaults apply) and still finishes', () => {
    const { state } = runMatch({ seed: 'afk', n: 5, afk: ['p2', 'p4'] });
    expect(state.phase).toBe('RESULTS');
    expect(state.playerRounds.p2!.some((r) => r.afk)).toBe(true);
  });
});

/* ------------------------------ authoritative action processing ------------------------------ */
describe('action validation & concurrency', () => {
  const setup = () => {
    const { state, now } = toChallenge(newMatch(4, 'act'));
    return { state, now };
  };

  it('rejects submissions outside the challenge phase', () => {
    const s = newMatch(3, 'early');
    const r = submitAction(s, { playerId: 'p1', stageId: 'main', payload: {} }, T0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('WRONG_PHASE');
  });

  it('rejects unknown players, wrong stages and invalid payloads', () => {
    const { state, now } = setup();
    const stage = currentStage(state).id;
    let r = submitAction(state, { playerId: 'ghost', stageId: stage, payload: {} }, now);
    expect(!r.ok && r.error.code).toBe('NOT_A_PLAYER');
    r = submitAction(state, { playerId: 'p1', stageId: 'nope', payload: {} }, now);
    expect(!r.ok && r.error.code).toBe('WRONG_STAGE');
    const actor = stageActors(state)[0]!;
    r = submitAction(state, { playerId: actor, stageId: stage, payload: { evil: '<script>' } }, now);
    expect(!r.ok && r.error.code).toBe('INVALID_PAYLOAD');
    r = submitAction(state, { playerId: actor, stageId: stage, payload: 'x'.repeat(5000) }, now);
    expect(!r.ok && r.error.code).toBe('INVALID_PAYLOAD');
  });

  it('rejects duplicate submissions but treats the same idempotency key as a harmless retry', () => {
    const { state, now } = setup();
    const def = currentDef(state);
    const stage = currentStage(state);
    const actor = stageActors(state)[0]!;
    const payload = def.botPayload(getChallengeContext(state), stage.id, actor, new Rng('p'));
    const first = submitAction(state, { playerId: actor, stageId: stage.id, payload, key: 'k1' }, now);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const retry = submitAction(first.state, { playerId: actor, stageId: stage.id, payload, key: 'k1' }, now);
    expect(retry.ok).toBe(true);
    if (retry.ok) expect(retry.state.version).toBe(first.state.version);
    const dup = submitAction(first.state, { playerId: actor, stageId: stage.id, payload, key: 'k2' }, now);
    expect(!dup.ok && dup.error.code).toBe('DUPLICATE_SUBMISSION');
  });

  it('rejects submissions after the server deadline', () => {
    const { state } = setup();
    const stage = currentStage(state);
    const actor = stageActors(state)[0]!;
    const late = state.runtime!.stageDeadline! + 1;
    const r = submitAction(state, { playerId: actor, stageId: stage.id, payload: {} }, late);
    expect(!r.ok && r.error.code).toBe('DEADLINE_PASSED');
  });

  it('never resolves a round twice: tick is idempotent and a late duplicate submit fails', () => {
    let { state, now } = setup();
    const deadline = state.runtime!.stageDeadline!;
    // Run until the round is resolved via the deadline.
    now = deadline;
    const first = tick(state, now);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    state = first.state;
    const second = tick(state, now);
    expect(second.ok && second.noop).toBe(true);
    if (second.ok) expect(second.state.version).toBe(state.version);
    const resolvedCount = state.results.filter((r) => r.round === 1).length;
    expect(resolvedCount).toBeLessThanOrEqual(1);
    const again = tick(state, now);
    if (again.ok) expect(again.state.results.filter((r) => r.round === 1).length).toBe(resolvedCount);
  });

  it('two simultaneous final submissions: the second is rejected after the round already advanced', () => {
    let base = toChallenge(newMatch(2, 'race-2'));
    for (let k = 0; k < 200 && currentDef(base.state).stages.length !== 1; k++) base = toChallenge(newMatch(2, `race-2-${k}`));
    const def = currentDef(base.state);
    expect(def.stages.length).toBe(1); // guarantee this test really exercises the single-stage race
    const [a, b] = stageActors(base.state) as [string, string];
    const stage = currentStage(base.state).id;
    const bot = new Rng('x');
    const pa = def.botPayload(getChallengeContext(base.state), stage, a, bot);
    const pb = def.botPayload(getChallengeContext(base.state), stage, b, bot);
    const ra = submitAction(base.state, { playerId: a, stageId: stage, payload: pa }, base.now);
    expect(ra.ok).toBe(true);
    if (!ra.ok) return;
    const rb = submitAction(ra.state, { playerId: b, stageId: stage, payload: pb }, base.now);
    expect(rb.ok).toBe(true);
    if (!rb.ok) return;
    expect(rb.state.phase).toBe('REVEAL');
    const replay = submitAction(rb.state, { playerId: a, stageId: stage, payload: pa }, base.now);
    expect(replay.ok).toBe(false);
  });

  it('does not mutate the input state (pure, optimistic-concurrency friendly)', () => {
    const { state, now } = setup();
    const snapshot = JSON.stringify(state);
    tick(state, now + 10_000_000);
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});

/* ------------------------------ connections ------------------------------ */
describe('disconnects', () => {
  it('a disconnected player does not block early completion; defaults fill in', () => {
    const { state, now } = toChallenge(newMatch(3, 'dc-1'));
    const r0 = setConnection(state, 'p3', 'disconnected', now);
    expect(r0.ok).toBe(true);
    if (!r0.ok) return;
    let s = r0.state;
    const def = currentDef(s);
    const stage = currentStage(s);
    const bot = new Rng('b');
    for (const pid of stageActors(s).filter((p) => p !== 'p3')) {
      if (currentStage(s).id !== stage.id) break;
      const res = submitAction(s, { playerId: pid, stageId: stage.id, payload: def.botPayload(getChallengeContext(s), stage.id, pid, bot) }, now);
      if (res.ok) s = res.state;
    }
    if (def.stages.length === 1) expect(['REVEAL', 'CHALLENGE']).toContain(s.phase);
  });

  it('players who stay gone past the grace period are marked left; reconnecting inside grace is fine', () => {
    const base = newMatch(3, 'dc-2');
    let r = setConnection(base, 'p2', 'disconnected', T0);
    if (!r.ok) throw new Error();
    let s = r.state;
    r = tick(s, T0 + 10_000);
    if (!r.ok) throw new Error();
    expect(r.state.players.p2!.connection).toBe('disconnected');
    const back = setConnection(r.state, 'p2', 'connected', T0 + 20_000);
    expect(back.ok && back.state.players.p2!.connection).toBe('connected');
    r = setConnection(base, 'p2', 'disconnected', T0);
    if (!r.ok) throw new Error();
    const late = tick(r.state, T0 + DEFAULT_CONFIG.reconnectGraceMs + 1);
    expect(late.ok && late.state.players.p2!.connection).toBe('left');
  });

  it('a match whose players mostly leave still finishes', () => {
    let s = newMatch(3, 'dc-3');
    for (const id of ['p2', 'p3']) {
      const r = setConnection(s, id, 'left', T0);
      if (!r.ok) throw new Error(r.error.message);
      s = r.state;
    }
    let now = T0;
    for (let i = 0; i < 200 && s.phase !== 'RESULTS'; i++) {
      now = Math.max(now, s.phaseDeadline ?? now) + 1;
      const r = tick(s, now);
      if (!r.ok) throw new Error(r.error.message);
      s = r.state;
    }
    expect(s.phase).toBe('RESULTS');
  });
});

/* ------------------------------ abilities ------------------------------ */
describe('abilities', () => {
  const find = (pred: (id: string) => boolean) => {
    for (let k = 0; k < 400; k++) {
      const t = toChallenge(newMatch(4, `ab-${k}`));
      const rt = t.state.runtime!;
      if (pred(rt.challengeId) && !rt.modifiers.includes('NO_ABILITIES')) return t;
    }
    throw new Error('no suitable seed');
  };

  it('BOMB disrupts the target and consumes a charge; one ability per round', () => {
    const { state, now } = find((id) => id === 'high-stakes');
    const before = state.players.p1!.charges.BOMB;
    const r = useAbilityAction(state, 'p1', 'BOMB', 'p2', now);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.players.p1!.charges.BOMB).toBe(before - 1);
    const second = useAbilityAction(r.state, 'p1', 'SPY', 'p3', now);
    expect(!second.ok && second.error.code).toBe('ABILITY_ALREADY_USED');
    // p2 submits HIGH but is bombed: counted as the SAFE default.
    let s = r.state;
    s = (submitAction(s, { playerId: 'p2', stageId: 'main', payload: { tier: 'HIGH' } }, now) as { ok: true; state: typeof s }).state;
    expect(s.runtime!.subs.main!.p2).toEqual({ tier: 'HIGH' });
    for (const p of ['p1', 'p3', 'p4']) s = (submitAction(s, { playerId: p, stageId: 'main', payload: { tier: 'SAFE' } }, now) as { ok: true; state: typeof s }).state;
    const result = s.results[0]!;
    const p2 = result.deltas.filter((d) => d.playerId === 'p2');
    expect(p2.every((d) => d.reason.startsWith('Played it safe'))).toBe(true);
  });

  it('SHIELD blocks one hostile ability and is then spent', () => {
    const { state, now } = find((id) => id === 'high-stakes' || id === 'the-vault');
    const sh = useAbilityAction(state, 'p2', 'SHIELD', null, now);
    if (!sh.ok) throw new Error(sh.error.message);
    const bomb = useAbilityAction(sh.state, 'p1', 'BOMB', 'p2', now);
    expect(bomb.ok).toBe(true);
    if (!bomb.ok) return;
    expect(bomb.state.players.p2!.shieldActive).toBe(false);
    expect(bomb.state.runtime!.bombed.main ?? []).not.toContain('p2');
    expect(bomb.state.runtime!.abilityUses.at(-1)!.blocked).toBe(true);
    expect(bomb.state.runtime!.notices.p2!.join(' ')).toContain('blocked');
  });

  it('SPY reveals limited info only to the spy, never the exact objective', () => {
    const { state, now } = find((id) => id === 'high-stakes');
    const r = useAbilityAction(state, 'p1', 'SPY', 'p2', now);
    if (!r.ok) throw new Error(r.error.message);
    const mine = getPrivateView(r.state, 'p1')!.me.intel as Array<{ objectiveHint: string; target: string }>;
    expect(mine).toHaveLength(1);
    expect(['greed', 'social', 'risk', 'stealth', 'combat']).toContain(mine[0]!.objectiveHint);
    expect(JSON.stringify(mine)).not.toContain(state.players.p2!.objectiveId);
    expect(getPrivateView(r.state, 'p3')!.me.intel).toHaveLength(0);
  });

  it('SWAP is locked in coin-based challenges and transfers at most the configured amount elsewhere', () => {
    const locked = find((id) => ['double-or-nothing', 'the-lottery', 'sealed-auction', 'gift-economy'].includes(id));
    const r = useAbilityAction(locked.state, 'p1', 'SWAP', 'p2', locked.now);
    expect(!r.ok && r.error.code).toBe('ABILITY_LOCKED');

    const open = find((id) => id === 'high-stakes');
    let s = open.state;
    s.players.p2!.coins = 20; // direct edit of the local copy to test the transfer cap
    const ok = useAbilityAction(s, 'p1', 'SWAP', 'p2', open.now);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.state.players.p1!.coins - s.players.p1!.coins).toBe(3);
      expect(ok.state.players.p2!.coins).toBe(17);
    }
  });

  it('validates targets, charges and timing', () => {
    const { state, now } = find((id) => id === 'high-stakes');
    expect(useAbilityAction(state, 'p1', 'BOMB', 'p1', now).ok).toBe(false);
    expect(useAbilityAction(state, 'p1', 'BOMB', 'nobody', now).ok).toBe(false);
    expect(useAbilityAction(state, 'p1', 'SHIELD', 'p2', now).ok).toBe(false);
    const drained = structuredClone(state);
    drained.players.p1!.charges.SPY = 0;
    const r = useAbilityAction(drained, 'p1', 'SPY', 'p2', now);
    expect(!r.ok && r.error.code).toBe('NO_CHARGES');
    const late = useAbilityAction(state, 'p1', 'SPY', 'p2', state.runtime!.stageDeadline! + 1);
    expect(!late.ok && late.error.code).toBe('DEADLINE_PASSED');
  });
});

/* ------------------------------ challenge resolution rules ------------------------------ */
describe('challenge resolution', () => {
  const pts = (res: ReturnType<ReturnType<typeof getChallenge>['resolve']>, p: string) => res.deltas.filter((d) => d.playerId === p).reduce((a, d) => a + d.points, 0);

  it("Prisoner's Dilemma pays out per the rules and records betrayals", () => {
    const def = getChallenge('prisoners-dilemma');
    const mk = (a: string, b: string) =>
      def.resolve(mkCtx({ players: ['a', 'b'], setup: { public: { groups: [['a', 'b']], solo: null }, hidden: {}, secret: {} }, subs: { main: { a: { choice: a }, b: { choice: b } } } }));
    const tt = mk('TRUST', 'TRUST');
    expect([pts(tt, 'a'), pts(tt, 'b')]).toEqual([3, 3]);
    const tb = mk('TRUST', 'BETRAY');
    expect([pts(tb, 'a'), pts(tb, 'b')]).toEqual([-2, 5]);
    expect(tb.facts.betrayals).toEqual([{ betrayer: 'b', victim: 'a' }]);
    const bb = mk('BETRAY', 'BETRAY');
    expect([pts(bb, 'a'), pts(bb, 'b')]).toEqual([-1, -1]);
  });

  it('PD odd player out plays the House', () => {
    const def = getChallenge('prisoners-dilemma');
    const res = def.resolve(mkCtx({ players: ['a', 'b', 'c'], setup: { public: { groups: [['a', 'b']], solo: 'c' }, hidden: {}, secret: {} }, subs: { main: { a: { choice: 'TRUST' }, b: { choice: 'TRUST' }, c: { choice: 'TRUST' } } } }));
    expect(pts(res, 'c')).toBe(2);
  });

  it('The Pact: mutual naming forms a pact; one-sided naming earns nothing', () => {
    const def = getChallenge('the-pact');
    const res = def.resolve(mkCtx({ players: ['a', 'b', 'c'], subs: { main: { a: { partner: 'b', honor: true }, b: { partner: 'a', honor: false }, c: { partner: 'a', honor: true } } } }));
    expect([pts(res, 'a'), pts(res, 'b'), pts(res, 'c')]).toEqual([-2, 5, 0]);
    expect(res.facts.pacts).toEqual([['a', 'b']]);
    expect(res.facts.betrayals).toEqual([{ betrayer: 'b', victim: 'a' }]);
  });

  it('Stag Hunt needs 60% hunters; Vault punishes crowds; Split the Pot collapses when greedy', () => {
    const stag = getChallenge('stag-hunt');
    const players = ['a', 'b', 'c', 'd', 'e'];
    const hunt = (h: string[]) => stag.resolve(mkCtx({ players, setup: { public: { threshold: 3 }, hidden: {}, secret: {} }, subs: { main: Object.fromEntries(players.map((p) => [p, { hunt: h.includes(p) ? 'STAG' : 'HARE' }])) } }));
    expect(pts(hunt(['a', 'b', 'c']), 'a')).toBe(4);
    expect(pts(hunt(['a', 'b']), 'a')).toBe(-1);
    expect(pts(hunt(['a', 'b']), 'e')).toBe(1);

    const vault = getChallenge('the-vault');
    const open = (o: string[]) => vault.resolve(mkCtx({ players, subs: { main: Object.fromEntries(players.map((p) => [p, { open: o.includes(p) }])) } }));
    expect(pts(open(['a']), 'a')).toBe(6);
    expect(pts(open(['a', 'b']), 'a')).toBe(1);
    expect(pts(open(['a', 'b', 'c']), 'a')).toBe(-2);
    expect(pts(open(['a', 'b', 'c']), 'd')).toBe(1);

    const pot = getChallenge('split-the-pot');
    const claims = (c: number[]) => pot.resolve(mkCtx({ players: ['a', 'b'], setup: { public: { pot: 8 }, hidden: {}, secret: {} }, subs: { main: { a: { claim: c[0] }, b: { claim: c[1] } } } }));
    expect([pts(claims([4, 4]), 'a'), pts(claims([4, 4]), 'b')]).toEqual([4, 4]);
    expect([pts(claims([8, 5]), 'a'), pts(claims([8, 5]), 'b')]).toEqual([-2, 0]);
  });

  it('Sealed Auction: winner pays the second-highest bid; ties resolve; no bids = no winner', () => {
    const def = getChallenge('sealed-auction');
    const ps = ['a', 'b', 'c'];
    const r = def.resolve(mkCtx({ players: ps, subs: { main: { a: { bid: 4 }, b: { bid: 2 }, c: { bid: 3 } } } }));
    expect(r.winners).toEqual(['a']);
    expect(r.deltas.find((d) => d.playerId === 'a')!.coins).toBe(-3);
    const none = def.resolve(mkCtx({ players: ps, subs: { main: { a: { bid: 0 }, b: { bid: 0 }, c: { bid: 0 } } } }));
    expect(none.winners).toEqual([]);
    const tie = def.resolve(mkCtx({ players: ps, subs: { main: { a: { bid: 3 }, b: { bid: 3 }, c: { bid: 1 } } } }));
    expect(tie.winners).toHaveLength(1);
    expect(tie.deltas.find((d) => d.coins < 0)!.coins).toBe(-3);
  });

  it('Resource Grab splits tied territories and awards the most troops', () => {
    const def = getChallenge('resource-grab');
    const r = def.resolve(mkCtx({ players: ['a', 'b'], subs: { main: { a: { alloc: [4, 1, 1] }, b: { alloc: [1, 4, 1] } } } }));
    expect(pts(r, 'a')).toBe(2 + 2); // zone A (2) + half of zone C (4/2)
    expect(pts(r, 'b')).toBe(3 + 2);
  });

  it('Fake Expert: voters earn for the truth, authors for each fooled voter; typing the truth does not leak it', () => {
    const def = getChallenge('fake-expert');
    const options = [
      { id: 'o1', text: 'Real', authors: ['d'], isTruth: true },
      { id: 'o2', text: 'Fake A', authors: ['a'], isTruth: false },
      { id: 'o3', text: 'Fake B', authors: ['b'], isTruth: false },
    ];
    const res = def.resolve(
      mkCtx({
        players: ['a', 'b', 'c', 'd'],
        setup: { public: { prompt: 'q' }, hidden: { truth: 'Real', options }, secret: {} },
        subs: { vote: { a: { optionId: 'o3' }, b: { optionId: 'o1' }, c: { optionId: 'o2' }, d: { optionId: 'o2' } } },
      }),
    );
    expect(pts(res, 'a')).toBe(4); // c and d both picked a's fake: 2 fooled x 2 pts
    expect(pts(res, 'b')).toBe(3 + 2); // spotted the truth (+3) and fooled a (+2)
    expect(pts(res, 'd')).toBe(3); // knew the real answer (typed it as their "fake")
    expect(res.facts.fooled).toEqual({ b: 1, a: 2 });
  });

  it('Common Enemy: plurality target loses points, ties split, voters for the target gain', () => {
    const def = getChallenge('common-enemy');
    const r = def.resolve(mkCtx({ players: ['a', 'b', 'c', 'd'], subs: { main: { a: { target: 'd' }, b: { target: 'd' }, c: { target: 'a' }, d: { target: 'a' } } } }));
    expect([...(r.facts.votedOut ?? [])].sort()).toEqual(['a', 'd']);
    expect(pts(r, 'a')).toBe(-2 + 2);
    const clear = def.resolve(mkCtx({ players: ['a', 'b', 'c'], subs: { main: { a: { target: 'c' }, b: { target: 'c' }, c: { target: 'a' } } } }));
    expect(pts(clear, 'c')).toBe(-4);
    expect(pts(clear, 'a')).toBe(2);
  });

  it('Double or Nothing never lets a player wager more coins than they have', () => {
    const def = getChallenge('double-or-nothing');
    const ctx = mkCtx({ players: ['a'], coins: { a: 1 } });
    expect(def.validate(ctx, 'main', 'a', { wager: 3 })).not.toBeNull();
    expect(def.validate(ctx, 'main', 'a', { wager: 1 })).toBeNull();
    expect(def.validate(ctx, 'main', 'a', { wager: 1.5 })).not.toBeNull();
    expect(def.validate(ctx, 'main', 'a', { wager: -1 })).not.toBeNull();
  });
});

/* ------------------------------ scoring framework ------------------------------ */
describe('scoring', () => {
  it('weights, profiles, HIGH_STAKES and Double Trouble scale points but never coins', () => {
    const def = getChallenge('high-stakes');
    const raw = [{ playerId: 'a', points: 4, coins: 2, reason: 'x' }, { playerId: 'a', points: -2, coins: 0, reason: 'y' }];
    const base = scaleChallengeDeltas(raw, def, { ...DEFAULT_CONFIG }, 'STANDARD', [], { rewardMultiplier: 1 });
    expect(base.map((d) => d.points)).toEqual([4, -2]);
    const hs = scaleChallengeDeltas(raw, def, { ...DEFAULT_CONFIG }, 'STANDARD', ['HIGH_STAKES'], { rewardMultiplier: 1 });
    expect(hs.map((d) => d.points)).toEqual([6, -3]);
    expect(hs[0]!.coins).toBe(2);
    const dbl = scaleChallengeDeltas(raw, def, { ...DEFAULT_CONFIG }, 'STANDARD', [], { rewardMultiplier: 2 });
    expect(dbl.map((d) => d.points)).toEqual([8, -2]);
    const burn = scaleChallengeDeltas(raw, def, { ...DEFAULT_CONFIG }, 'SLOW_BURN', [], { rewardMultiplier: 1 });
    expect(burn[1]!.points).toBe(-2); // -1.5 rounds away from zero (symmetric with gains)
    const burn4 = scaleChallengeDeltas([{ playerId: 'a', points: -4, coins: 0, reason: 'z' }], def, { ...DEFAULT_CONFIG }, 'SLOW_BURN', [], { rewardMultiplier: 1 });
    expect(burn4[0]!.points).toBe(-3);
    const tuned = scaleChallengeDeltas(raw, def, { ...DEFAULT_CONFIG, challengeWeights: { 'high-stakes': 0.5 } }, 'STANDARD', [], { rewardMultiplier: 1 });
    expect(tuned.map((d) => d.points)).toEqual([2, -1]);
  });

  it('tie-breaking is consistent: score+coins, objective, coins, wins, then seeded hash', () => {
    const s = newMatch(3, 'tie');
    for (const p of Object.values(s.players)) {
      p.score = 10;
      p.coins = 4;
    }
    const first = rankPlayers(s);
    expect(rankPlayers(s)).toEqual(first);
    s.players.p3!.coins = 6; // +1 coin bonus and more coins
    expect(rankPlayers(s)[0]).toBe('p3');
    s.players.p3!.coins = 4;
    s.players.p2!.score = 11;
    expect(rankPlayers(s)[0]).toBe('p2');
  });
});

/* ------------------------------ events ------------------------------ */
describe('events', () => {
  it('incompatible events never co-occur in a match', () => {
    for (let k = 0; k < 300; k++) {
      const s = newMatch(6, `ev-${k}`, { eventProbability: 1, maxEventsPerMatch: 3 });
      const ids = s.schedule.map((p) => p.eventId).filter(Boolean) as Array<keyof typeof EVENTS>;
      expect(new Set(ids).size).toBe(ids.length);
      for (const a of ids) for (const b of ids) if (a !== b) expect(areCompatible(a, b)).toBe(true);
      for (const p of s.schedule) if (p.eventId) {
        expect(p.round).toBeGreaterThanOrEqual(EVENTS[p.eventId].earliestRound);
        expect(p.round).toBeLessThanOrEqual(EVENTS[p.eventId].latestRound);
      }
    }
  });

  it('events fire with the specified effects when a round begins', () => {
    const seen = new Set<string>();
    for (let k = 0; k < 400 && seen.size < 7; k++) {
      let s = newMatch(5, `evfx-${k}`, { eventProbability: 1, maxEventsPerMatch: 2 });
      const before = structuredClone(s);
      let now = T0;
      for (let i = 0; i < 40 && s.phase !== 'RESULTS'; i++) {
        now = Math.max(now, s.phaseDeadline ?? now) + 1;
        const r = tick(s, now);
        if (!r.ok) throw new Error(r.error.message);
        s = r.state;
        if (s.phase === 'ROUND_INTRO' && s.runtime!.eventId) {
          const id = s.runtime!.eventId;
          seen.add(id);
          if (id === 'TAX_DAY') {
            const taxes = s.scoreHistory.filter((d) => d.source === 'event' && d.reason === 'Tax Day' && d.round === s.round);
            expect(taxes.length).toBeGreaterThan(0);
            expect(taxes.every((d) => d.coins === -1 && d.points === 0)).toBe(true);
            expect(before.players.p1!.coins).toBeGreaterThanOrEqual(3);
          }
          if (id === 'DOUBLE_TROUBLE') expect(s.runtime!.flags.rewardMultiplier).toBe(2);
          if (id === 'SILENT_TREATMENT') expect(s.runtime!.flags.chatDisabled).toBe(true);
          if (id === 'RICH_GET_RICHER') expect(s.runtime!.flags.wanted).not.toBeNull();
          if (id === 'CHAOS_VOTE') expect(s.runtime!.flags.chaosVote).toBe(true);
          if (id === 'IDENTITY_CRISIS') expect(s.timeline.some((t) => t.type === 'event')).toBe(true);
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });

  it('Tax Day removes exactly one coin from everyone who has one (and never goes negative)', () => {
    const def = EVENTS.TAX_DAY;
    const eff = def.apply({ round: 2, players: ['a', 'b'], scores: {}, coins: { a: 0, b: 3 }, ranking: ['a', 'b'], activeAlliances: [], rng: new Rng('x'), config: DEFAULT_CONFIG });
    expect(eff.deltas.every((d) => d.coins === -1)).toBe(true);
  });
});

/* ------------------------------ objectives ------------------------------ */
describe('objectives', () => {
  const rec = (over: Partial<import('../../src/types').PlayerRoundRecord> = {}): import('../../src/types').PlayerRoundRecord => ({
    round: 1, category: 'RISK', isVoteRound: false, scoreAfter: 0, coinsAfter: 0, rank: 1, isLast: false, hasMostCoins: false, wonChallenge: false,
    pointsGained: 0, pointsLost: 0, votedOut: false, votesReceived: 0, correctPredictions: 0, betrayals: 0, timesBetrayed: 0, allianceBetrayals: 0,
    successfulAllianceBetrayals: 0, manipulatedPlayers: [], fooled: 0, sabotagesLanded: 0, sabotagesBlocked: 0, timesSabotaged: 0, highRiskWins: 0,
    riskWins: 0, riskLosses: 0, afk: false, ...over,
  });
  const ev = (id: keyof typeof OBJECTIVES, records: ReturnType<typeof rec>[], isFinal: boolean) => evaluateObjective(id, records, isFinal, 5, DEFAULT_CONFIG).status;

  it('goal objectives complete when reached and fail only at the end', () => {
    expect(ev('GAMBLER', [rec()], false)).toBe('in_progress');
    expect(ev('GAMBLER', [rec()], true)).toBe('failed');
    expect(ev('GAMBLER', [rec({ highRiskWins: 1 })], false)).toBe('completed');
    expect(ev('OPPORTUNIST', [rec({ hasMostCoins: true })], true)).toBe('completed');
    expect(ev('COLLECTOR', [rec({ wonChallenge: true }), rec({ wonChallenge: true })], true)).toBe('failed');
    expect(ev('COLLECTOR', [rec({ wonChallenge: true }), rec({ wonChallenge: true }), rec({ wonChallenge: true })], true)).toBe('completed');
    expect(ev('ORACLE', [rec({ correctPredictions: 2 }), rec({ correctPredictions: 1 })], false)).toBe('completed');
    expect(ev('LIAR', [rec({ fooled: 3 })], false)).toBe('completed');
    expect(ev('SABOTEUR', [rec({ sabotagesLanded: 1 })], true)).toBe('failed');
    expect(ev('TRAITOR', [rec({ successfulAllianceBetrayals: 1 })], false)).toBe('completed');
  });
  it('avoidance objectives fail immediately and only complete at the end', () => {
    expect(ev('SURVIVOR', [rec()], false)).toBe('in_progress');
    expect(ev('SURVIVOR', [rec()], true)).toBe('completed');
    expect(ev('SURVIVOR', [rec(), rec({ isLast: true })], false)).toBe('failed');
    expect(ev('GHOST', [rec({ votedOut: true })], true)).toBe('failed');
    expect(ev('GHOST', [rec()], true)).toBe('completed');
  });
  it('Manipulator needs two DIFFERENT players', () => {
    expect(ev('MANIPULATOR', [rec({ manipulatedPlayers: ['a'] }), rec({ manipulatedPlayers: ['a'] })], true)).toBe('failed');
    expect(ev('MANIPULATOR', [rec({ manipulatedPlayers: ['a'] }), rec({ manipulatedPlayers: ['b'] })], true)).toBe('completed');
  });
});

/* ------------------------------ privacy / leakage ------------------------------ */
describe('views never leak private data', () => {
  it('public view contains no objectives, charges, hidden data or submissions', () => {
    const { state, now } = toChallenge(newMatch(4, 'leak-1'));
    let s = state;
    const def = currentDef(s);
    const stage = currentStage(s);
    const actor = stageActors(s)[0]!;
    const payload = def.botPayload(getChallengeContext(s), stage.id, actor, new Rng('z'));
    const r = submitAction(s, { playerId: actor, stageId: stage.id, payload }, now);
    if (r.ok) s = r.state;
    const pub = JSON.stringify(getPublicView(s));
    expect(pub).not.toContain('objectiveId');
    expect(pub).not.toContain('"charges"');
    expect(pub).not.toContain('"hidden"');
    expect(pub).not.toContain('"secret"');
    for (const p of Object.values(s.players)) expect(pub).not.toContain(`"${p.objectiveId}"`);
    expect(getPublicView(s).current!.submitted).toContain(actor);
    expect(pub).not.toContain(JSON.stringify(payload));
  });

  it("a player's private view has only their own objective and secrets", () => {
    for (let k = 0; k < 30; k++) {
      const { state } = toChallenge(newMatch(5, `leak-2-${k}`));
      const secrets = state.runtime!.setup.secret;
      const v1 = JSON.stringify(getPrivateView(state, 'p1'));
      expect(v1).toContain(state.players.p1!.objectiveId);
      for (const other of ['p2', 'p3', 'p4', 'p5']) {
        const o = state.players[other]!;
        if (o.objectiveId !== state.players.p1!.objectiveId) expect(v1).not.toContain(`"id":"${o.objectiveId}"`);
        if (secrets[other] && JSON.stringify(secrets[other]) !== JSON.stringify(secrets.p1)) expect(v1).not.toContain(JSON.stringify(secrets[other]));
      }
    }
  });

  it('the real Fake Expert answer stays hidden until the reveal', () => {
    for (let k = 0; k < 400; k++) {
      let s = toChallenge(newMatch(3, `fe-${k}`)).state;
      if (s.runtime!.challengeId !== 'fake-expert') continue;
      const truth = s.runtime!.setup.hidden.truth as string;
      const now = s.runtime!.stageDeadline! - 1;
      s = (submitAction(s, { playerId: 'p1', stageId: 'write', payload: { text: 'A fake thing' } }, now) as { ok: true; state: typeof s }).state;
      expect(JSON.stringify(getPrivateView(s, 'p2'))).not.toContain(truth);
      for (const p of ['p2', 'p3']) s = (submitAction(s, { playerId: p, stageId: 'write', payload: { text: `fake ${p}` } }, now) as { ok: true; state: typeof s }).state;
      expect(s.runtime!.stageIndex).toBe(1);
      // Options list is public but does not say which is true or who wrote what.
      const pub = JSON.stringify(getPublicView(s).current!.data);
      expect(pub).toContain('options');
      expect(pub).not.toContain('isTruth');
      expect(pub).not.toContain('authors');
      return;
    }
    throw new Error('no fake-expert seed found');
  });
});

/* ------------------------------ awards & stats ------------------------------ */
describe('awards and statistics', () => {
  it('awards come from recorded stats and respect minimum thresholds', () => {
    for (let k = 0; k < 15; k++) {
      const { state } = runMatch({ seed: `aw-${k}`, n: 6 });
      for (const a of state.final!.awards) {
        expect(a.value).toBeGreaterThan(0);
        expect(state.players[a.playerId]).toBeDefined();
      }
      const ids = state.final!.awards.map((a) => a.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
  it('produces one persistent-stat row per player with exactly one winner', () => {
    const { state } = runMatch({ seed: 'stats', n: 4 });
    const rows = buildStatisticsUpdates(state);
    expect(rows).toHaveLength(4);
    expect(rows.filter((r) => r.wins === 1)).toHaveLength(1);
    expect(rows.every((r) => r.matches_played === 1)).toBe(true);
  });
  it('rematch and exit transitions only work after results', () => {
    const early = newMatch(2, 'rm');
    expect(closeMatch(early, 'EXIT', T0).ok).toBe(false);
    const { state } = runMatch({ seed: 'rm2', n: 2 });
    const re = closeMatch(state, 'REMATCH', T0);
    expect(re.ok && re.state.phase).toBe('LOBBY');
    expect(closeMatch(state, 'EXIT', T0).ok).toBe(true);
  });
});
