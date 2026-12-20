import { useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { animate, useReducedMotion } from 'framer-motion';
import { sfx } from '../../services/audio';

export const cx = (...c: Array<string | false | null | undefined>): string => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'ghost' | 'danger' | 'quiet';
export function Button({ variant = 'primary', className, onClick, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const base = 'min-h-12 px-5 rounded-xl font-bold tracking-wide transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed select-none';
  const v: Record<Variant, string> = {
    primary: 'bg-gold text-ink hover:brightness-105',
    danger: 'bg-blood text-ink hover:brightness-105',
    ghost: 'border border-ivory/25 text-ivory hover:bg-ivory/10',
    quiet: 'text-ash hover:text-ivory',
  };
  return (
    <button
      {...p}
      onClick={(e) => {
        sfx('tap');
        onClick?.(e);
      }}
      className={cx(base, v[variant], className)}
    />
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl bg-ink-2 border border-ivory/10 p-4 sm:p-5', className)}>{children}</div>;
}

export function Eyebrow({ children, tone = 'ash' }: { children: ReactNode; tone?: 'ash' | 'gold' | 'blood' }) {
  return <p className={cx('text-xs font-bold uppercase tracking-[0.2em]', tone === 'gold' ? 'text-gold' : tone === 'blood' ? 'text-blood' : 'text-ash')}>{children}</p>;
}

export function Avatar({ emoji, size = 'md', ring }: { emoji: string; size?: 'sm' | 'md' | 'lg'; ring?: boolean }) {
  const s = size === 'sm' ? 'h-8 w-8 text-lg' : size === 'lg' ? 'h-16 w-16 text-4xl' : 'h-11 w-11 text-2xl';
  return (
    <span aria-hidden className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-ink-3', s, ring && 'ring-2 ring-gold')}>
      {emoji}
    </span>
  );
}

export function TimerBar({ frac, secs, urgent }: { frac: number; secs: number; urgent?: boolean }) {
  return (
    <div className="flex items-center gap-3" role="timer" aria-label={`${secs} seconds left`}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-ivory/10">
        <div className={cx('h-full rounded-full transition-[width] duration-200 ease-linear', urgent || secs <= 5 ? 'bg-blood' : 'bg-gold')} style={{ width: `${Math.round(frac * 100)}%` }} />
      </div>
      <span className={cx('tabular w-9 text-right text-sm font-bold', secs <= 5 ? 'text-blood' : 'text-ivory')}>{secs}s</span>
    </div>
  );
}

/** Counts from the previous value to the new one (instant under reduced motion). */
export function CountUp({ value, className, signed }: { value: number; className?: string; signed?: boolean }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const prev = useRef(0);
  useEffect(() => {
    if (reduce) {
      setShown(value);
      prev.current = value;
      return;
    }
    const c = animate(prev.current, value, { duration: 0.9, ease: 'easeOut', onUpdate: (v) => setShown(Math.round(v)) });
    prev.current = value;
    return () => c.stop();
  }, [value, reduce]);
  const text = signed && shown > 0 ? `+${shown}` : String(shown);
  return <span className={cx('tabular', className)}>{text}</span>;
}

export function Chip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'gold' | 'blood' }) {
  return (
    <span className={cx('inline-block rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider', tone === 'gold' ? 'bg-gold/15 text-gold' : tone === 'blood' ? 'bg-blood/15 text-blood' : 'bg-ivory/10 text-ivory/80')}>
      {children}
    </span>
  );
}

export const CATEGORY_LABEL: Record<string, string> = {
  BLUFF: 'Bluff', PREDICTION: 'Prediction', NEGOTIATION: 'Negotiation', RISK: 'Risk', VOTING: 'Voting', STRATEGY: 'Strategy',
};
