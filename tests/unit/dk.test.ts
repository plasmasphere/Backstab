import { describe, expect, it } from 'vitest';
import { computeOffset } from '../../src/dk/clock';
import { activeLines, charactersOf, formatClock, isAssigned, nextLine, normalizeCode, phaseAt, trackPath, trackPlan, validRoomCode } from '../../src/dk/timeline';
import { parseHash } from '../../src/dk/router';
import { friendly } from '../../src/dk/api';
import type { Character, Line } from '../../src/dk/types';

const line = (id: string, s: number, e: number): Line => ({ id, scene_id: 's', character_id: 'c', start_ms: s, end_ms: e, text: id, sort: 0 });

describe('clock', () => {
  it('estimates offset from the request midpoint', () => {
    expect(computeOffset(1000, 1100, 5050)).toBe(4000); // server 5050 at local midpoint 1050
    expect(computeOffset(1000, 1000, 900)).toBe(-100);
  });
});

describe('phases and lines', () => {
  it('moves countdown -> live -> ended on the shared clock', () => {
    expect(phaseAt(999, 1000, 500)).toBe('countdown');
    expect(phaseAt(1000, 1000, 500)).toBe('live');
    expect(phaseAt(1499, 1000, 500)).toBe('live');
    expect(phaseAt(1500, 1000, 500)).toBe('ended');
  });
  it('finds active and next lines', () => {
    const ls = [line('a', 0, 100), line('b', 100, 200), line('c', 150, 300)];
    expect(activeLines(ls, 50).map((l) => l.id)).toEqual(['a']);
    expect(activeLines(ls, 160).map((l) => l.id)).toEqual(['b', 'c']);
    expect(activeLines(ls, 300)).toEqual([]);
    expect(nextLine(ls, 120)?.id).toBe('c');
    expect(nextLine(ls, 300)).toBeNull();
  });
});

describe('track alignment', () => {
  it('seeks into a track that started before the position', () => {
    expect(trackPlan(120, 1120)).toEqual({ delayMs: 0, seekSec: 1 });
  });
  it('delays a track that has not started yet', () => {
    expect(trackPlan(500, 100)).toEqual({ delayMs: 400, seekSec: 0 });
  });
  it('handles negative offsets (recording began before scene start)', () => {
    expect(trackPlan(-200, 0)).toEqual({ delayMs: 0, seekSec: 0.2 });
  });
});

describe('assignments and codes', () => {
  const chars: Character[] = [{ id: 'c1', scene_id: 's', name: 'A', description: '', sort: 1 }, { id: 'c2', scene_id: 's', name: 'B', description: '', sort: 2 }];
  it('maps characters to players', () => {
    const a = { c1: 'u1', c2: 'u1' };
    expect(charactersOf(a, chars, 'u1')).toHaveLength(2);
    expect(charactersOf(a, chars, 'u2')).toHaveLength(0);
    expect(isAssigned(a, 'u1')).toBe(true);
    expect(isAssigned(a, 'u9')).toBe(false);
  });
  it('normalizes and validates room codes', () => {
    expect(normalizeCode(' ab-c1d9 ')).toBe('ABC1D');
    expect(validRoomCode('ABC1D')).toBe(true);
    expect(validRoomCode('ABC1')).toBe(false);
  });
  it('builds storage paths that match the server policy', () => {
    expect(trackPath('r', 's', 'u', 'webm')).toBe('r/s/u.webm');
  });
  it('formats the clock', () => { expect(formatClock(65_000)).toBe('1:05'); expect(formatClock(-5)).toBe('0:00'); });
});

describe('router and errors', () => {
  it('parses hash routes', () => {
    expect(parseHash('#/room/abc')).toEqual({ name: 'room', id: 'abc' });
    expect(parseHash('#/join/K3P9X')).toEqual({ name: 'home', code: 'K3P9X' });
    expect(parseHash('#/board')).toEqual({ name: 'board' });
    expect(parseHash('')).toEqual({ name: 'home' });
  });
  it('maps server errors to friendly text', () => {
    expect(friendly({ message: 'room_full' })).toMatch(/full/);
    expect(friendly({ message: 'weird' })).toMatch(/Something went wrong/);
  });
});

import { parseTimestamp, youtubeId } from '../../src/dk/timeline';
describe('youtube helpers', () => {
  it('extracts ids from the common link shapes', () => {
    const id = '9d4AG8Z7aVk';
    expect(youtubeId(`https://www.youtube.com/watch?v=${id}&t=10s`)).toBe(id);
    expect(youtubeId(`https://youtu.be/${id}?si=abc`)).toBe(id);
    expect(youtubeId(`https://m.youtube.com/shorts/${id}`)).toBe(id);
    expect(youtubeId(`https://www.youtube.com/embed/${id}`)).toBe(id);
    expect(youtubeId(id)).toBe(id);
  });
  it('rejects other hosts and junk', () => {
    expect(youtubeId('https://evil.com/watch?v=9d4AG8Z7aVk')).toBeNull();
    expect(youtubeId('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(youtubeId('not a url')).toBeNull();
  });
  it('parses timestamps', () => {
    expect(parseTimestamp('90')).toBe(90);
    expect(parseTimestamp('1:30')).toBe(90);
    expect(parseTimestamp('1:02:03')).toBe(3723);
    expect(parseTimestamp('abc')).toBeNull();
    expect(parseTimestamp('1:5')).toBeNull();
  });
});
