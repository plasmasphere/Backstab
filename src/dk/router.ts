import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home'; code?: string }
  | { name: 'room'; id: string }
  | { name: 'board' }
  | { name: 'me' }
  | { name: 'admin' };

export function parseHash(h: string): Route {
  const p = h.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (p[0] === 'room' && p[1]) return { name: 'room', id: p[1] };
  if (p[0] === 'join' && p[1]) return { name: 'home', code: p[1] };
  if (p[0] === 'board') return { name: 'board' };
  if (p[0] === 'me') return { name: 'me' };
  if (p[0] === 'admin') return { name: 'admin' };
  return { name: 'home' };
}

export function useRoute(): Route {
  const [r, setR] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setR(parseHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}
export const go = (path: string): void => { window.location.hash = path; };
