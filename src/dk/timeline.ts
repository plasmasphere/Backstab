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

/** Extracts the 11-character video id from a youtube.com or youtu.be link (watch, shorts, embed, live). */
export function youtubeId(input: string): string | null {
  const t = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(t)) return t;
  try {
    const u = new URL(t);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else { const m = /^\/(shorts|embed|live|v)\/([^/?]+)/.exec(u.pathname); id = m?.[2] ?? null; }
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}

/** Seconds from "90", "1:30" or "1:02:03". Returns null when it is not a time. */
export function parseTimestamp(input: string): number | null {
  const t = input.trim();
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(t);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}
