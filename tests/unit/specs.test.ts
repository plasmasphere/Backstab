import { describe, it, expect } from 'vitest';
import { createMatch, tick, submitAction, getPrivateView, currentStage, stageActors, ALL_CHALLENGES } from '../../src/engine';
import type { MatchState } from '../../src/types';
import { specFor, autoFill, fixDistinct, isComplete, initialValues } from '../../src/features/challenges/specs';
import type { SpecInput } from '../../src/features/challenges/specs';

const T0 = 1_700_000_000_000;

function setup(n: number, challengeId: string, seed: string): MatchState {
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, avatar: '🙂' }));
  const out = createMatch({ matchId: 'm', seed, players, now: T0, config: { stageDurationScale: 0.1 } });
  if (!out.ok) throw new Error(out.error.message);
  const s = out.state;
  (s.schedule[0] as { challengeId: string; modifiers: string[] }).challengeId = challengeId;
  (s.schedule[0] as { modifiers: string[] }).modifiers = [];
  return s;
}

function toChallenge(s0: MatchState): MatchState {
  let s = s0;
  let now = T0;
  for (let i = 0; i < 6 && s.phase !== 'CHALLENGE'; i++) {
    now = Math.max(now, s.phaseDeadline ?? now);
    const r = tick(s, now);
    if (!r.ok) throw new Error(r.error.message);
    s = r.state;
  }
  return s;
}

function inputFor(s: MatchState, pid: string): SpecInput {
  const v = getPrivateView(s, pid)!;
  return {
    challengeId: v.current!.challenge.id,
    stageId: v.current!.stage!.id,
    me: pid,
    players: v.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, coins: p.coins })),
    participants: v.players.map((p) => p.id),
    actors: v.current!.actors,
    data: v.current!.data,
    secret: v.me.secret,
    mySubs: v.me.mySubmissions,
  };
}

describe('decision specs produce payloads the engine accepts', () => {
  for (const def of ALL_CHALLENGES) {
    for (const n of [3, 4, 7]) {
      if (n < def.minPlayers || n > def.maxPlayers) continue;
      it(`${def.id} with ${n} players (autofill variants)`, () => {
        for (const pick of [0, 1, 2]) {
          let s = toChallenge(setup(n, def.id, `spec-${def.id}-${n}-${pick}`));
          expect(s.phase).toBe('CHALLENGE');
          expect(s.runtime!.challengeId).toBe(def.id);
          let guard = 0;
          while (s.phase === 'CHALLENGE' && guard++ < 6) {
            const stage = currentStage(s);
            const actors = stageActors(s);
            for (const pid of actors) {
              if (s.phase !== 'CHALLENGE' || currentStage(s).id !== stage.id) break;
              const res = specFor(inputFor(s, pid));
              expect(res.status, `${def.id}/${stage.id} actor ${pid} must get a form`).toBe('decide');
              if (res.status !== 'decide') continue;
              const init = initialValues(res.spec);
              expect(typeof init).toBe('object');
              const vals = fixDistinct(res.spec, autoFill(res.spec, pick));
              expect(isComplete(res.spec, vals), `${def.id}/${stage.id} autofill complete`).toBe(true);
              const r = submitAction(s, { playerId: pid, stageId: stage.id, payload: vals }, T0 + 1000);
              expect(r.ok, r.ok ? '' : `${def.id}/${stage.id}: ${r.error.message}`).toBe(true);
              if (r.ok) s = r.state;
            }
            if (s.phase === 'CHALLENGE' && currentStage(s).id === stage.id) {
              // Non-actors: they must get a wait message, never a form.
              const non = s.runtime!.participants.find((p) => !actors.includes(p));
              if (non) expect(specFor(inputFor(s, non)).status).toBe('wait');
              break;
            }
          }
          expect(['RESOLUTION', 'REVEAL']).toContain(s.phase);
        }
      });
    }
  }
});

describe('spec specifics', () => {
  it('hides a player’s own fake from their vote options', () => {
    let s = toChallenge(setup(4, 'fake-expert', 'own-fake'));
    for (const pid of ['p0', 'p1', 'p2', 'p3']) {
      const r = submitAction(s, { playerId: pid, stageId: 'write', payload: { text: `Fake ${pid}` } }, T0 + 1000);
      if (r.ok) s = r.state;
    }
    expect(currentStage(s).id).toBe('vote');
    const res = specFor(inputFor(s, 'p1'));
    expect(res.status).toBe('decide');
    if (res.status !== 'decide') return;
    const f = res.spec.fields[0]!;
    expect(f.kind === 'choice' && f.options.some((o) => String(o.label) === 'Fake p1')).toBe(false);
    expect(f.kind === 'choice' && f.options.some((o) => String(o.label) === 'Fake p2')).toBe(true);
  });
  it('exile never offers the leader a YES vote', () => {
    const s = toChallenge(setup(4, 'exile', 'exile-x'));
    const leader = s.runtime!.setup.public.leader as string;
    const res = specFor(inputFor(s, leader));
    expect(res.status === 'decide' && res.spec.fields[0]!.kind === 'choice' && (res.spec.fields[0] as { options: Array<{ value: unknown }> }).options.every((o) => o.value === false)).toBe(true);
  });
  it('does not leak other players’ secrets into spec input', () => {
    const s = toChallenge(setup(4, 'poker-face', 'leak'));
    const v = getPrivateView(s, 'p0')!;
    expect(JSON.stringify(v.me.secret)).toContain('card');
    expect(JSON.stringify(v.current!.data)).not.toContain('card');
  });
});
