import { useState } from 'react';
import type { PrivateView } from '../../engine';
import type { AllianceKind } from '../../types';
import { useClient } from '../../hooks/game';
import { Avatar, Button, Chip, Panel, cx } from '../common/ui';
import { DecisionForm, describePayload } from '../challenges/DecisionForm';
import { specFor } from '../challenges/specs';
import type { SpecInput } from '../challenges/specs';

const KINDS: Array<{ id: AllianceKind; label: string; blurb: string }> = [
  { id: 'no_sabotage', label: 'No sabotage', blurb: 'Promise not to bomb or swap each other.' },
  { id: 'protect', label: 'Protect', blurb: 'Promise to look out for each other.' },
  { id: 'coin_offer', label: 'Coin offer', blurb: 'Promise to share coins.' },
  { id: 'vote_against', label: 'Vote against', blurb: 'Promise to vote against a chosen target.' },
];

export function specInputFor(view: PrivateView, pid: string, secret: unknown): SpecInput | null {
  const cur = view.current;
  if (!cur || !cur.stage) return null;
  return {
    challengeId: cur.challenge.id,
    stageId: cur.stage.id,
    me: pid,
    players: view.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, coins: p.coins })),
    participants: view.players.map((p) => p.id),
    actors: cur.actors,
    data: cur.data,
    secret,
    mySubs: pid === view.me.id ? view.me.mySubmissions : {},
  };
}

export function SocialPanel({ view, canAct }: { view: PrivateView; canAct: boolean }) {
  const client = useClient();
  const cur = view.current!;
  const me = view.me;
  const others = view.players.filter((p) => p.id !== me.id && p.connection !== 'left');
  const nameOf = (id: string) => view.players.find((p) => p.id === id)?.name ?? id;
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState<'none' | 'ally' | 'suggest'>('none');
  const [members, setMembers] = useState<string[]>([]);
  const [kind, setKind] = useState<AllianceKind>('no_sabotage');
  const [target, setTarget] = useState<string>('');
  const [suggestTo, setSuggestTo] = useState<string | null>(null);

  const myInput = specInputFor(view, me.id, me.secret);
  const mySpec = myInput ? specFor(myInput) : null;
  const pending = me.alliances.filter((a) => a.status === 'pending' && !a.accepted.includes(me.id));
  const active = me.alliances.filter((a) => a.status === 'active');
  const report = (p: Promise<{ ok: boolean; error?: string }>, ok = 'Done.') => { void p.then((r) => setMsg(r.ok ? ok : (r.error ?? 'Not allowed.'))); };

  return (
    <div className="space-y-3">
      {cur.flags.chaosVote && (
        <Panel>
          <div className="mb-2 flex items-center gap-2"><Chip tone="blood">Chaos vote</Chip><span className="text-sm text-ash">Nominate someone to take the heat.</span></div>
          <div className="flex flex-wrap gap-2">
            {others.map((p) => (
              <Button key={p.id} variant={me.nomination === p.id ? 'primary' : 'ghost'} className="!min-h-10 !px-3 text-sm" onClick={() => report(client.nominate(p.id), `Nominated ${p.name}.`)}>
                {p.avatar} {p.name}
              </Button>
            ))}
          </div>
        </Panel>
      )}

      {me.suggestionsReceived.length > 0 && (
        <Panel>
          <Chip tone="gold">Whispers</Chip>
          <ul className="mt-2 space-y-1 text-sm">
            {me.suggestionsReceived.map((s, i) => (
              <li key={i}><b>{nameOf(s.from)}</b> suggests: <span className="text-gold">{mySpec && mySpec.status === 'decide' ? describePayload(mySpec.spec, s.payload) : JSON.stringify(s.payload)}</span></li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-ash">A suggestion is only advice — you decide.</p>
        </Panel>
      )}

      {pending.map((a) => (
        <Panel key={a.id} className="border-gold/40">
          <p className="text-sm"><b>{a.members.filter((m) => m !== me.id).map(nameOf).join(' & ')}</b> proposed an alliance: <b>{KINDS.find((k) => k.id === a.kind)?.label ?? a.kind}</b>{a.target ? ` against ${nameOf(a.target)}` : ''}.</p>
          <div className="mt-2 flex gap-2">
            <Button className="!min-h-10 flex-1" onClick={() => report(client.respondAlliance(a.id, true), 'Alliance accepted.')}>Accept</Button>
            <Button variant="ghost" className="!min-h-10 flex-1" onClick={() => report(client.respondAlliance(a.id, false), 'Declined.')}>Decline</Button>
          </div>
        </Panel>
      ))}

      {active.length > 0 && (
        <p className="text-xs text-ash">Active alliances: {active.map((a) => `${a.members.filter((m) => m !== me.id).map(nameOf).join(' & ')} (${KINDS.find((k) => k.id === a.kind)?.label})`).join(' · ')}. Harm an ally and it counts as a betrayal.</p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" className="!min-h-10 text-sm" onClick={() => setOpen(open === 'ally' ? 'none' : 'ally')} aria-expanded={open === 'ally'}>Propose alliance</Button>
        {cur.challenge.suggestable && cur.stage && canAct && (
          <Button variant="ghost" className="!min-h-10 text-sm" onClick={() => setOpen(open === 'suggest' ? 'none' : 'suggest')} aria-expanded={open === 'suggest'}>Whisper a suggestion</Button>
        )}
      </div>

      {open === 'ally' && (
        <Panel>
          <p className="mb-2 text-sm font-semibold">Pick 1–2 partners</p>
          <div className="flex flex-wrap gap-2">
            {others.map((p) => {
              const on = members.includes(p.id);
              return (
                <button key={p.id} type="button" aria-pressed={on} onClick={() => setMembers(on ? members.filter((m) => m !== p.id) : members.length < 2 ? [...members, p.id] : members)} className={cx('min-h-10 rounded-full border px-3 text-sm', on ? 'border-gold bg-gold/15' : 'border-ivory/20')}>{p.avatar} {p.name}</button>
              );
            })}
          </div>
          <select aria-label="Alliance type" value={kind} onChange={(e) => setKind(e.target.value as AllianceKind)} className="mt-3 h-11 w-full rounded-xl border border-ivory/20 bg-ink-3 px-3">
            {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label} — {k.blurb}</option>)}
          </select>
          {kind === 'vote_against' && (
            <select aria-label="Target" value={target} onChange={(e) => setTarget(e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-ivory/20 bg-ink-3 px-3">
              <option value="">Choose a target…</option>
              {others.filter((p) => !members.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <Button className="mt-3 w-full" disabled={members.length < 1 || (kind === 'vote_against' && !target)} onClick={() => { report(client.proposeAlliance([me.id, ...members], kind, kind === 'vote_against' ? target : undefined), 'Alliance proposed.'); setOpen('none'); setMembers([]); }}>Send proposal</Button>
          <p className="mt-2 text-xs text-ash">Alliances are promises, not rules. Breaking one is possible — and remembered.</p>
        </Panel>
      )}

      {open === 'suggest' && (
        <Panel>
          <p className="mb-2 text-sm font-semibold">Suggest to…</p>
          <div className="flex flex-wrap gap-2">
            {others.map((p) => <button key={p.id} type="button" aria-pressed={suggestTo === p.id} onClick={() => setSuggestTo(p.id)} className={cx('min-h-10 rounded-full border px-3 text-sm', suggestTo === p.id ? 'border-gold bg-gold/15' : 'border-ivory/20')}><Avatar emoji={p.avatar} size="sm" /> {p.name}</button>)}
          </div>
          {suggestTo && (() => {
            const inp = specInputFor(view, suggestTo, null);
            const r = inp ? specFor({ ...inp, actors: inp.participants }) : null;
            if (!r || r.status !== 'decide') return <p className="mt-2 text-sm text-ash">Nothing to suggest for them here.</p>;
            return (
              <div className="mt-3">
                <DecisionForm key={suggestTo} spec={r.spec} submitLabel={`Whisper to ${nameOf(suggestTo)}`} onSubmit={async (v) => { const res = await client.suggest(suggestTo, v); setMsg(res.ok ? 'Whisper sent.' : (res.error ?? 'Not allowed.')); if (res.ok) setOpen('none'); return res.ok ? null : (res.error ?? 'Not allowed.'); }} />
              </div>
            );
          })()}
        </Panel>
      )}

      {msg && <p role="status" className="text-sm text-ash">{msg}</p>}
    </div>
  );
}
