import type { Character, Line } from './types';

export type Phase = 'countdown' | 'live' | 'ended';

export const phaseAt = (now: number, startsAt: number, durationMs: number): Phase =>
  now < startsAt ? 'countdown' : now < startsAt + durationMs ? 'live' : 'ended';

export const activeLines = (lines: Line[], t: number): Line[] => lines.filter((l) => t >= l.start_ms && t < l.end_ms);

export function nextLine(lines: Line[], t: number): Line | null {
  let best: Line | null = null;
  for (const l of lines) if (l.start_ms > t && (!best || l.start_ms < best.start_ms)) best = l;
  return best;
}

/** Where a recorded track should be when the scene clock reads posMs. Offset is the track's start relative to scene start. */
export function trackPlan(offsetMs: number, posMs: number): { delayMs: number; seekSec: number } {
  const rel = posMs - offsetMs;
  return rel >= 0 ? { delayMs: 0, seekSec: rel / 1000 } : { delayMs: -rel, seekSec: 0 };
}

export const characterOwner = (assignments: Record<string, string>, characterId: string): string | null => assignments[characterId] ?? null;

export const charactersOf = (assignments: Record<string, string>, characters: Character[], userId: string): Character[] =>
  characters.filter((c) => assignments[c.id] === userId);

export const isAssigned = (assignments: Record<string, string>, userId: string): boolean => Object.values(assignments).includes(userId);

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const normalizeCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
export const validRoomCode = (s: string): boolean => /^[A-Z0-9]{5}$/.test(s);

export function trackPath(roomId: string, sessionId: string, userId: string, ext: string): string {
  return `${roomId}/${sessionId}/${userId}.${ext}`;
}
