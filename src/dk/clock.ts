import { api } from './api';

let offset = 0;
let rtt = 0;
export const lastRtt = (): number => rtt;

/** Server clock minus local clock, using the midpoint of the request as the best estimate of when the server answered. */
export function computeOffset(t0: number, t1: number, server: number): number {
  return server - (t0 + t1) / 2;
}
export const serverNow = (): number => Date.now() + offset;

export async function syncClock(samples = 5): Promise<number> {
  let best = { rtt: Infinity, off: offset };
  for (let i = 0; i < samples; i++) {
    const t0 = Date.now();
    try {
      const s = await api.serverTime();
      const t1 = Date.now();
      if (t1 - t0 < best.rtt) best = { rtt: t1 - t0, off: computeOffset(t0, t1, Number(s)) };
    } catch {
      /* ignore one failed sample */
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  offset = best.off;
  rtt = Number.isFinite(best.rtt) ? best.rtt : rtt;
  return best.rtt;
}

export function startClockSync(): () => void {
  void syncClock();
  const id = setInterval(() => void syncClock(3), 30_000);
  return () => clearInterval(id);
}
