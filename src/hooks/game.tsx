import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { GameClient } from '../services/client';
import type { PrivateView } from '../engine';
import { isMuted, subscribeMuted } from '../services/audio';

const Ctx = createContext<GameClient | null>(null);

export function GameProvider({ client, children }: { client: GameClient; children: ReactNode }) {
  return <Ctx.Provider value={client}>{children}</Ctx.Provider>;
}

export function useClient(): GameClient {
  const c = useContext(Ctx);
  if (!c) throw new Error('GameProvider missing');
  return c;
}

export function useView(): PrivateView {
  const c = useClient();
  const v = useSyncExternalStore(c.subscribe.bind(c), () => c.getView());
  if (!v) throw new Error('No match view');
  return v;
}

/** Ticks a clock so countdowns re-render. */
export function useNow(intervalMs = 250): number {
  const c = useClient();
  const [now, setNow] = useState(() => c.now());
  useEffect(() => {
    const id = setInterval(() => setNow(c.now()), intervalMs);
    return () => clearInterval(id);
  }, [c, intervalMs]);
  return now;
}

export function useCountdown(deadline: number | null, totalMs?: number): { secs: number; frac: number } {
  const now = useNow(200);
  if (deadline === null) return { secs: 0, frac: 0 };
  const left = Math.max(0, deadline - now);
  return { secs: Math.ceil(left / 1000), frac: totalMs ? Math.min(1, left / totalMs) : 0 };
}

export function useMuted(): boolean {
  return useSyncExternalStore(subscribeMuted, isMuted);
}
