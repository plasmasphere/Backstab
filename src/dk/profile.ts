import { AVATARS } from './types';

export interface LocalProfile { name: string; avatar: string }
const KEY = 'dk.profile';

export function loadProfile(): LocalProfile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<LocalProfile>;
      return { name: String(p.name ?? '').slice(0, 24), avatar: p.avatar ?? AVATARS[0]! };
    }
  } catch { /* ignore */ }
  return { name: '', avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)]! };
}
export function saveProfile(p: LocalProfile): void {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ }
}
