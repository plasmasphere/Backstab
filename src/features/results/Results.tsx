import { motion, useReducedMotion } from 'framer-motion';
import { Crown, RotateCcw, LogOut, Award as AwardIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PrivateView } from '../../engine';
import { useClient } from '../../hooks/game';
import { Avatar, Button, CountUp, Eyebrow, Panel } from '../common/ui';
import { sfx } from '../../services/audio';

export function Results({ view }: { view: PrivateView }) {
  const client = useClient();
  const reduce = useReducedMotion();
  const [msg, setMsg] = useState<string | null>(null);
  const f = view.final;
  const byId = (id: string) => view.players.find((p) => p.id === id);
  useEffect(() => {
    if (!f) return;
    sfx(f.winners.includes(view.me.id) ? 'win' : 'lose');
  }, [f?.winners.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!f) return <Panel><p className="py-6 text-center font-display text-2xl">Tallying final scores…</p></Panel>;
  const winners = f.winners.map(byId).filter(Boolean);
  const iWon = f.winners.includes(view.me.id);

  return (
    <div className="space-y-5">
      <motion.div initial={reduce ? false : { scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
        <Panel className="border-gold/50 text-center">
          <Crown className="mx-auto text-gold" size={34} aria-hidden />
          <Eyebrow tone="gold">{winners.length > 1 ? 'Joint winners' : 'Winner'}</Eyebrow>
          <div className="my-3 flex justify-center gap-3">{winners.map((w) => <Avatar key={w!.id} emoji={w!.avatar} size="lg" ring />)}</div>
          <h2 className="font-display text-4xl leading-none">{winners.map((w) => w!.name).join(' & ')}</h2>
          <p className="mt-2 text-ash">{iWon ? 'That was you. Everyone will remember.' : 'Not you. Plan your revenge.'}</p>
        </Panel>
      </motion.div>

      <Panel>
        <Eyebrow>Final standings</Eyebrow>
        <ol className="mt-3 space-y-2">
          {f.ranking.map((r) => {
            const p = byId(r.playerId);
            return (
              <li key={r.playerId} className="rounded-xl bg-ink-3 px-3 py-2">
                <div className="flex items-center gap-3">
                  <span className="tabular w-6 text-center font-black text-ash">{r.rank}</span>
                  <Avatar emoji={p?.avatar ?? '?'} size="sm" />
                  <span className="flex-1 truncate font-semibold">{r.playerId === view.me.id ? 'You' : p?.name}</span>
                  <CountUp value={r.total} className="text-2xl font-black text-gold" />
                </div>
                <p className="mt-1 pl-9 text-xs text-ash">
                  {r.score} pts + {r.coinBonus} from {r.coins} coins · objective <b className="text-ivory/80">{r.objectiveId.toLowerCase()}</b> {r.objectiveCompleted ? `✓ (+${r.objectiveReward} included)` : '✗'}
                </p>
              </li>
            );
          })}
        </ol>
      </Panel>

      <Panel>
        <Eyebrow>Awards</Eyebrow>
        {f.awards.length === 0 ? <p className="mt-2 text-sm text-ash">No awards earned this time.</p> : (
          <ul className="mt-2 space-y-3">
            {f.awards.map((a) => (
              <li key={a.id} className="flex items-start gap-3"><AwardIcon className="mt-1 text-gold" size={18} aria-hidden /><div><p className="font-bold">{a.name} <span className="font-normal text-ash">— {byId(a.playerId)?.name}</span></p><p className="text-sm text-ash">{a.description}</p></div></li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel>
        <Eyebrow>Round by round</Eyebrow>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="text-ash"><th className="py-1 pr-3 font-semibold">Round</th>{view.players.map((p) => <th key={p.id} className="px-2 text-center font-semibold">{p.avatar}</th>)}</tr></thead>
            <tbody>
              {view.results.map((r) => (
                <tr key={r.round} className="border-t border-ivory/10"><td className="py-2 pr-3">{r.round}. {r.challengeName}</td>{view.players.map((p) => <td key={p.id} className="tabular px-2 text-center">{r.scoreboard.find((s) => s.playerId === p.id)?.score ?? '–'}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel>
        <Eyebrow>Match timeline</Eyebrow>
        <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-sm">
          {view.timeline.filter((t) => t.round > 0).map((t, i) => <li key={i} className="text-ivory/80"><span className="text-ash">R{t.round}</span> · {t.text}</li>)}
        </ul>
      </Panel>

      {msg && <p role="alert" className="text-center text-sm text-blood">{msg}</p>}
      <div className="grid grid-cols-1 gap-3 pb-4 sm:grid-cols-2 safe-b">
        <Button onClick={() => void client.rematch().then((r) => setMsg(r.ok ? null : (r.error ?? 'Could not start a rematch.')))}><RotateCcw className="mr-2 inline" size={18} aria-hidden />Rematch</Button>
        <Button variant="ghost" onClick={() => client.exit()}><LogOut className="mr-2 inline" size={18} aria-hidden />Leave</Button>
      </div>
    </div>
  );
}
