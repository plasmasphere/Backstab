import { motion, useReducedMotion } from 'framer-motion';
import type { PrivateView } from '../../engine';
import { Avatar, cx } from '../common/ui';
import { Coins, Wifi, WifiOff } from 'lucide-react';

export function PlayerStrip({ view, highlight }: { view: PrivateView; highlight?: string[] }) {
  const reduce = useReducedMotion();
  const sorted = [...view.players].sort((a, b) => a.rank - b.rank);
  return (
    <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" aria-label="Scoreboard">
      {sorted.map((p) => {
        const me = p.id === view.me.id;
        return (
          <motion.li layout={!reduce} key={p.id} className={cx('flex min-w-[5.5rem] shrink-0 flex-col items-center rounded-xl border px-2 py-2', me ? 'border-gold/60 bg-gold/10' : 'border-ivory/10 bg-ink-2', highlight?.includes(p.id) && 'ring-2 ring-gold')}>
            <div className="relative">
              <Avatar emoji={p.avatar} size="sm" />
              <span className="absolute -right-1 -top-1 rounded-full bg-ink px-1 text-[10px] font-bold text-ash">#{p.rank}</span>
            </div>
            <span className="mt-1 max-w-full truncate text-xs font-semibold">{me ? 'You' : p.name}</span>
            <span className="tabular text-base font-black text-ivory">{p.score}</span>
            <span className="flex items-center gap-1 text-[11px] text-ash tabular"><Coins size={11} aria-hidden />{p.coins}{p.connection !== 'connected' && <WifiOff size={11} className="text-blood" aria-label="disconnected" />}{p.connection === 'connected' && <Wifi size={0} aria-hidden />}</span>
          </motion.li>
        );
      })}
    </ul>
  );
}
