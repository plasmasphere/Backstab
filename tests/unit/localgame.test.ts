import { describe, it, expect } from 'vitest';
import { LocalGame } from '../../src/services/local-sim/LocalGame';
import { specFor, autoFill, fixDistinct } from '../../src/features/challenges/specs';
import { specInputFor } from '../../src/features/game/SocialPanel';

async function play(bots: number, seed: string) {
  let t = 1_700_000_000_000;
  const g = new LocalGame({ humanName: 'Me', humanAvatar: '🦁', botCount: bots, seed, clock: () => t, autoStart: false, config: { stageDurationScale: 0.2 } });
  let guard = 0;
  while (g.getView()!.phase !== 'RESULTS' && guard++ < 5000) {
    const v = g.getView()!;
    if (v.phase === 'CHALLENGE' && v.current?.stage && !v.current.submitted.includes('you')) {
      const inp = specInputFor(v, 'you', v.me.secret)!;
      const r = specFor(inp);
      if (r.status === 'decide') {
        const res = await g.submit(v.current.stage.id, fixDistinct(r.spec, autoFill(r.spec)));
        expect(res.ok, res.error).toBe(true);
      }
    }
    t += 500;
    g.step(t);
  }
  return g;
}

describe('LocalGame (practice mode, simulated players)', () => {
  for (const bots of [1, 3, 9]) {
    it(`plays a whole match with ${bots} simulated opponents through the client API`, async () => {
      const g = await play(bots, `lg-${bots}`);
      const v = g.getView()!;
      expect(v.phase).toBe('RESULTS');
      expect(v.final!.ranking).toHaveLength(bots + 1);
      expect(v.results).toHaveLength(4);
      expect(g.mode).toBe('practice');
    });
  }

  it('exposes only the private view: no other player’s objective or hidden data', async () => {
    const g = new LocalGame({ humanName: 'Me', humanAvatar: '🦁', botCount: 3, seed: 'leak', autoStart: false });
    const json = JSON.stringify(g.getView());
    expect(json).not.toContain('bot-1"],"objective');
    expect((g.getView() as unknown as Record<string, unknown>).objectives).toBeUndefined();
    expect(g.getView()!.me.objective.id).toBeTruthy();
  });

  it('rejects out-of-turn and invalid submissions with an error message', async () => {
    const g = new LocalGame({ humanName: 'Me', humanAvatar: '🦁', botCount: 2, seed: 'bad', autoStart: false });
    const r = await g.submit('main', { nonsense: true });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });

  it('rematch starts a fresh match with the same table', async () => {
    const g = await play(2, 'rematch');
    const ids = g.getView()!.players.map((p) => p.id).join();
    expect((await g.rematch()).ok).toBe(true);
    const v = g.getView()!;
    expect(v.phase).toBe('OBJECTIVES');
    expect(v.players.map((p) => p.id).join()).toBe(ids);
    expect(v.players.every((p) => p.score === 0)).toBe(true);
  });
});
