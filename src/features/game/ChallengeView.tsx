import { useState } from 'react';
import { Check, ChevronDown, Eye } from 'lucide-react';
import type { PrivateView } from '../../engine';
import { useClient, useCountdown } from '../../hooks/game';
import { Avatar, Chip, CATEGORY_LABEL, Eyebrow, Panel, TimerBar } from '../common/ui';
import { DecisionForm } from '../challenges/DecisionForm';
import { specFor } from '../challenges/specs';
import { AbilityBar } from './AbilityBar';
import { SocialPanel, specInputFor } from './SocialPanel';

export function ChallengeView({ view }: { view: PrivateView }) {
  const client = useClient();
  const cur = view.current!;
  const stage = cur.stage;
  const total = stage ? Math.max(1, (cur.challenge.stages.find((s) => s.id === stage.id)?.durationSec ?? 30) * 1000) : 1;
  const cd = useCountdown(stage?.deadline ?? null, total);
  const [showRules, setShowRules] = useState(false);
  const me = view.me;
  const input = specInputFor(view, me.id, me.secret);
  const result = input ? specFor(input) : null;
  const mine = stage ? me.mySubmissions[stage.id] : undefined;
  const submitted = !!stage && (mine !== undefined || cur.submitted.includes(me.id));
  const actorSet = new Set(cur.actors);
  const waitingOn = cur.actors.filter((a) => !cur.submitted.includes(a));
  const canAct = !!stage && actorSet.has(me.id) && !submitted;

  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="gold">{CATEGORY_LABEL[cur.challenge.category] ?? cur.challenge.category}</Chip>
          {cur.modifiers.map((m) => <Chip key={m} tone="blood">{m.replace(/_/g, ' ').toLowerCase()}</Chip>)}
          {cur.event && <Chip tone="blood">{cur.event.name}</Chip>}
        </div>
        <h2 className="mt-2 font-display text-2xl leading-tight sm:text-3xl">{cur.challenge.name}</h2>
        {stage && (
          <p className="mt-1 text-sm text-ash">
            {stage.count > 1 ? `Step ${stage.index + 1} of ${stage.count} · ` : ''}
            {stage.label}
          </p>
        )}
        <div className="mt-3">{stage && <TimerBar frac={cd.frac} secs={cd.secs} />}</div>
        <button type="button" onClick={() => setShowRules((v) => !v)} aria-expanded={showRules} className="mt-3 flex min-h-10 items-center gap-1 text-sm text-ash hover:text-ivory">
          How it works <ChevronDown size={16} className={showRules ? 'rotate-180 transition' : 'transition'} aria-hidden />
        </button>
        {showRules && (
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ivory/80">
            {cur.challenge.instructions.map((t) => <li key={t}>{t}</li>)}
          </ul>
        )}
      </Panel>

      {cur.event?.announcement && <p className="rounded-xl border border-blood/40 bg-blood/10 px-4 py-3 text-sm"><b className="text-blood">{cur.event.name}:</b> {cur.event.announcement}</p>}

      {me.notices.length > 0 && (
        <div className="space-y-1" aria-live="polite">
          {me.notices.map((n, i) => <p key={i} className="rounded-lg bg-blood/10 px-3 py-2 text-sm text-blood">{n}</p>)}
        </div>
      )}

      <Panel>
        {canAct && result?.status === 'decide' ? (
          <DecisionForm key={`${cur.round}:${stage?.id}`} spec={result.spec} onSubmit={async (v) => { const r = await client.submit(stage!.id, v); return r.ok ? null : (r.error ?? 'Rejected.'); }} />
        ) : submitted ? (
          <div className="flex items-center gap-3 py-2"><span className="grid h-10 w-10 place-items-center rounded-full bg-gold text-ink"><Check aria-hidden /></span><div><p className="font-bold">Locked in</p><p className="text-sm text-ash">{waitingOn.length ? `Waiting for ${waitingOn.length} more…` : 'Everyone is in.'}</p></div></div>
        ) : (
          <p className="py-2 text-ash">{result?.status === 'wait' ? result.message : 'Waiting…'}</p>
        )}
      </Panel>

      <Panel>
        <Eyebrow>Who has decided</Eyebrow>
        <ul className="mt-2 flex flex-wrap gap-2">
          {view.players.filter((p) => actorSet.has(p.id)).map((p) => {
            const done = cur.submitted.includes(p.id);
            return (
              <li key={p.id} className="flex items-center gap-1 rounded-full bg-ink-3 py-1 pl-1 pr-3 text-sm" aria-label={`${p.name} ${done ? 'has decided' : 'is thinking'}`}>
                <Avatar emoji={p.avatar} size="sm" /> {p.id === me.id ? 'You' : p.name}
                <span className={done ? 'text-gold' : 'text-ash'}>{done ? <Check size={14} aria-hidden /> : '…'}</span>
              </li>
            );
          })}
        </ul>
      </Panel>

      {me.intel.length > 0 && (
        <Panel>
          <Eyebrow tone="gold">Spy intel</Eyebrow>
          <ul className="mt-2 space-y-1 text-sm">
            {(me.intel as Array<{ target: string; coins: number; score: number; hasActed: boolean; objectiveHint: string; totalCharges: number }>).map((x, i) => {
              const p = view.players.find((q) => q.id === x.target);
              return <li key={i} className="flex items-start gap-2"><Eye size={16} className="mt-0.5 text-gold" aria-hidden /><span><b>{p?.name}</b>: {x.coins} coins · {x.score} pts · {x.totalCharges} charges · {x.hasActed ? 'has acted' : 'not yet acted'} · objective hint: <i>{x.objectiveHint}</i></span></li>;
            })}
          </ul>
        </Panel>
      )}

      <Panel><AbilityBar view={view} /></Panel>
      <SocialPanel view={view} canAct={canAct} />

      {cur.feed.length > 0 && (
        <ul className="space-y-1 text-xs text-ash" aria-label="Round feed">{cur.feed.slice(-4).map((f, i) => <li key={i}>• {f.text}</li>)}</ul>
      )}
    </div>
  );
}
