import { motion, useReducedMotion } from 'framer-motion';
import { Target, Trophy } from 'lucide-react';
import type { PrivateView } from '../../engine';
import { useCountdown } from '../../hooks/game';
import { Avatar, CATEGORY_LABEL, Chip, CountUp, Eyebrow, Panel, TimerBar } from '../common/ui';
import { PlayerStrip } from './PlayerStrip';
import { useEffect } from 'react';
import { sfx } from '../../services/audio';

export function ObjectiveView({ view }: { view: PrivateView }) {
  const o = view.me.objective;
  const cd = useCountdown(view.phaseDeadline, 10_000);
  return (
    <div className="space-y-4">
      <Panel className="border-gold/40">
        <Eyebrow tone="gold">Your secret objective</Eyebrow>
        <div className="mt-3 flex items-center gap-3"><Target className="text-gold" aria-hidden /><h2 className="font-display text-3xl">{o.name}</h2></div>
        <p className="mt-2 text-lg text-ivory/90">{o.description}</p>
        <div className="mt-4 flex flex-wrap gap-2"><Chip tone="gold">+{o.reward} points if completed</Chip><Chip>Difficulty {'★'.repeat(o.difficulty)}</Chip></div>
        <p className="mt-4 text-sm text-ash">Only you can see this. Complete it quietly — or bluff about it.</p>
      </Panel>
      <TimerBar frac={cd.frac} secs={cd.secs} />
      <Panel><Eyebrow>The table</Eyebrow><div className="mt-2"><PlayerStrip view={view} /></div></Panel>
    </div>
  );
}

export function IntroView({ view }: { view: PrivateView }) {
  const c = view.current!;
  const cd = useCountdown(view.phaseDeadline, 6_000);
  return (
    <div className="space-y-4">
      <Panel>
        <Eyebrow tone="gold">Round {c.round} of {view.totalRounds}</Eyebrow>
        <h2 className="mt-2 font-display text-4xl leading-none">{c.challenge.name}</h2>
        <div className="mt-2 flex flex-wrap gap-2"><Chip tone="gold">{CATEGORY_LABEL[c.challenge.category]}</Chip>{c.modifiers.map((m) => <Chip key={m} tone="blood">{m.replace(/_/g, ' ').toLowerCase()}</Chip>)}</div>
        <p className="mt-3 text-lg text-ivory/90">{c.challenge.description}</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-ivory/80">{c.challenge.instructions.map((t) => <li key={t}>{t}</li>)}</ul>
      </Panel>
      {c.event && <Panel className="border-blood/40"><Eyebrow tone="blood">Chaos event</Eyebrow><p className="mt-1 text-xl font-bold">{c.event.name}</p><p className="text-ivory/80">{c.event.announcement ?? c.event.description}</p></Panel>}
      <TimerBar frac={cd.frac} secs={cd.secs} />
    </div>
  );
}

export function ResolvingView() {
  return <Panel><p className="py-6 text-center font-display text-2xl">Counting the damage…</p></Panel>;
}

export function RevealView({ view }: { view: PrivateView }) {
  const reduce = useReducedMotion();
  const r = view.results[view.results.length - 1];
  const cd = useCountdown(view.phaseDeadline, 12_000);
  useEffect(() => {
    if (!r) return;
    const mine = r.deltas.filter((d) => d.playerId === view.me.id).reduce((a, d) => a + d.points, 0);
    sfx('reveal');
    const t = setTimeout(() => sfx(mine >= 0 ? 'win' : 'lose'), 600);
    return () => clearTimeout(t);
  }, [r?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return <ResolvingView />;
  const byPlayer = view.players.map((p) => {
    const ds = r.deltas.filter((d) => d.playerId === p.id);
    return { p, points: ds.reduce((a, d) => a + d.points, 0), coins: ds.reduce((a, d) => a + d.coins, 0), reasons: ds.map((d) => d.reason) };
  });
  const nameOf = (id: string) => view.players.find((p) => p.id === id)?.name ?? id;
  return (
    <div className="space-y-4">
      <motion.div initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        <Panel className="border-gold/40">
          <Eyebrow tone="gold">Reveal · {r.challengeName}</Eyebrow>
          <h2 className="mt-2 font-display text-3xl leading-tight">{r.reveal.headline}</h2>
          {r.winners.length > 0 && <p className="mt-2 flex items-center gap-2 text-gold"><Trophy size={18} aria-hidden /> {r.winners.map(nameOf).join(', ')}</p>}
          {r.eventAnnouncement && <p className="mt-2 text-sm text-blood">{r.eventAnnouncement}</p>}
        </Panel>
      </motion.div>

      {r.reveal.lines.length > 0 && (
        <Panel>
          <ul className="space-y-2">
            {r.reveal.lines.map((l, i) => {
              const p = view.players.find((x) => x.id === l.playerId);
              return <motion.li key={i} initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: reduce ? 0 : 0.15 * i }} className="flex items-start gap-2 text-ivory/90">{p ? <Avatar emoji={p.avatar} size="sm" /> : <span className="w-8" />}<span>{l.text}</span></motion.li>;
            })}
          </ul>
        </Panel>
      )}

      <Panel>
        <Eyebrow>Points this round</Eyebrow>
        <ul className="mt-2 divide-y divide-ivory/10">
          {byPlayer.sort((a, b) => b.points - a.points).map(({ p, points, coins, reasons }) => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <Avatar emoji={p.avatar} size="sm" />
              <div className="min-w-0 flex-1"><p className="truncate font-semibold">{p.id === view.me.id ? 'You' : p.name}</p><p className="truncate text-xs text-ash">{reasons.join(' · ') || 'No change'}</p></div>
              <div className="text-right"><CountUp value={points} signed className={points < 0 ? 'text-xl font-black text-blood' : points > 0 ? 'text-xl font-black text-gold' : 'text-xl font-black text-ash'} />{coins !== 0 && <p className="text-xs text-ash tabular">{coins > 0 ? '+' : ''}{coins} coin{Math.abs(coins) === 1 ? '' : 's'}</p>}</div>
            </li>
          ))}
        </ul>
      </Panel>
      <TimerBar frac={cd.frac} secs={cd.secs} />
    </div>
  );
}

export function ScoreView({ view }: { view: PrivateView }) {
  const cd = useCountdown(view.phaseDeadline, 5_000);
  const sorted = [...view.players].sort((a, b) => a.rank - b.rank);
  const last = view.round >= view.totalRounds;
  return (
    <div className="space-y-4">
      <Panel>
        <Eyebrow tone="gold">Standings after round {view.round}</Eyebrow>
        <ol className="mt-3 space-y-2">
          {sorted.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-xl bg-ink-3 px-3 py-2">
              <span className="tabular w-6 text-center font-black text-ash">{p.rank}</span>
              <Avatar emoji={p.avatar} size="sm" />
              <span className="flex-1 truncate font-semibold">{p.id === view.me.id ? 'You' : p.name}</span>
              <span className="text-xs text-ash tabular">{p.coins} coins</span>
              <CountUp value={p.score} className="w-10 text-right text-xl font-black" />
            </li>
          ))}
        </ol>
      </Panel>
      <p className="text-center text-sm text-ash">{last ? 'Final scoring next…' : 'Next round starting soon…'}</p>
      <TimerBar frac={cd.frac} secs={cd.secs} />
    </div>
  );
}
