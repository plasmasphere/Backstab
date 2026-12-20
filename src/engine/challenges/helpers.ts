import type { ChallengeCtx, PlayerId, RawDelta, Reveal, RoundFacts } from '../../types';
import type { Rng } from '../randomization/rng';

/* ---------- payload validation (all payloads are untrusted client input) ---------- */

export const isObj = (x: unknown): x is Record<string, any> => typeof x === 'object' && x !== null && !Array.isArray(x);

export const isInt = (x: unknown, min: number, max: number): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;

/** Player id that participates in this round. */
export const isPlayerId = (ctx: ChallengeCtx, x: unknown): x is PlayerId =>
  typeof x === 'string' && ctx.players.includes(x);

/** Trim, strip control characters, collapse whitespace; null if empty or too long. Output must still be HTML-escaped by the UI. */
export function cleanText(x: unknown, max = 60): string | null {
  if (typeof x !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const t = x.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length >= 1 && t.length <= max ? t : null;
}

export const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/* ---------- ledger: collects score lines so reveals show a clear breakdown ---------- */

export class Ledger {
  readonly lines: RawDelta[] = [];

  add(playerId: PlayerId, points: number, reason: string, coins = 0): void {
    if (points === 0 && coins === 0) return;
    this.lines.push({ playerId, points, coins, reason });
  }

  points(playerId: PlayerId): number {
    return this.lines.filter((l) => l.playerId === playerId).reduce((a, l) => a + l.points, 0);
  }

  /** Players with the highest strictly-positive point total. */
  winners(players: PlayerId[]): PlayerId[] {
    let best = 0;
    for (const p of players) best = Math.max(best, this.points(p));
    if (best <= 0) return [];
    return players.filter((p) => this.points(p) === best);
  }
}

/* ---------- grouping / tallies ---------- */

/**
 * Shuffle players into pairs. With an odd count either one player is left
 * `solo` (plays the "house") or the last group becomes a triple.
 */
export function groupPlayers(rng: Rng, players: PlayerId[], oddMode: 'solo' | 'triple'): { groups: PlayerId[][]; solo: PlayerId | null } {
  const shuffled = rng.shuffle(players);
  const groups: PlayerId[][] = [];
  let solo: PlayerId | null = null;
  let i = 0;
  while (i < shuffled.length) {
    const remaining = shuffled.length - i;
    if (remaining === 3 && oddMode === 'triple') {
      groups.push(shuffled.slice(i, i + 3));
      i += 3;
    } else if (remaining === 1) {
      if (oddMode === 'triple' && groups.length > 0) {
        (groups[groups.length - 1] as PlayerId[]).push(shuffled[i] as PlayerId);
      } else {
        solo = shuffled[i] as PlayerId;
      }
      i += 1;
    } else {
      groups.push(shuffled.slice(i, i + 2));
      i += 2;
    }
  }
  return { groups, solo };
}

export function tally(votes: Array<[voter: PlayerId, target: PlayerId | null | undefined]>): Record<PlayerId, number> {
  const counts: Record<PlayerId, number> = {};
  for (const [, target] of votes) {
    if (!target) continue;
    counts[target] = (counts[target] ?? 0) + 1;
  }
  return counts;
}

/** Keys with the highest count (>0). */
export function topOf(counts: Record<string, number>): string[] {
  let best = 0;
  for (const v of Object.values(counts)) best = Math.max(best, v);
  if (best <= 0) return [];
  return Object.keys(counts).filter((k) => counts[k] === best);
}

export function emptyFacts(partial: Partial<RoundFacts> = {}): RoundFacts {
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
    ...partial,
  };
}

export const submissionOf = (ctx: ChallengeCtx, stage: string, p: PlayerId): any => ctx.subs[stage]?.[p] ?? null;

export const simpleReveal = (headline: string, ledger: Ledger, data: any, lines: Reveal['lines'] = []): Reveal => ({
  headline,
  lines: [
    ...lines,
    ...ledger.lines.map((l) => ({
      playerId: l.playerId,
      text: `${l.points >= 0 ? '+' : ''}${l.points} pts${l.coins ? `, ${l.coins > 0 ? '+' : ''}${l.coins} coins` : ''} — ${l.reason}`,
    })),
  ],
  data,
});

/** Canonical JSON (sorted keys) so payload equality is order-independent. */
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (isObj(x)) {
    return `{${Object.keys(x)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(x) ?? 'null';
}

/** Pick a random other player (for bots). */
export const randomOther = (ctx: ChallengeCtx, me: PlayerId, rng: Rng): PlayerId | null => {
  const others = ctx.players.filter((p) => p !== me);
  return others.length ? rng.pick(others) : null;
};

export const ALL_ABILITIES = ['BOMB', 'SHIELD', 'SPY', 'SWAP'] as const;
export const NO_SWAP = ['BOMB', 'SHIELD', 'SPY'] as const;
