import { useState } from 'react';
import type { AbilityId } from '../../types';
import type { PrivateView } from '../../engine';
import { ABILITY_INFO } from '../../engine';
import { useClient } from '../../hooks/game';
import { Button, cx } from '../common/ui';
import { Bomb, Shield, Eye, ArrowLeftRight } from 'lucide-react';
import { sfx } from '../../services/audio';

const ICON = { BOMB: Bomb, SHIELD: Shield, SPY: Eye, SWAP: ArrowLeftRight } as const;

export function AbilityBar({ view }: { view: PrivateView }) {
  const client = useClient();
  const cur = view.current!;
  const me = view.me;
  const [picking, setPicking] = useState<AbilityId | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const locked = cur.abilitiesAllowed.length === 0;
  const targets = view.players.filter((p) => p.id !== me.id && p.connection !== 'left');
  const abilities = Object.keys(ABILITY_INFO) as AbilityId[];

  const fire = (a: AbilityId, t: string | null) => {
    void client.useAbility(a, t).then((r) => {
      setMsg(r.ok ? `${ABILITY_INFO[a].name} used.` : (r.error ?? 'Not allowed.'));
      if (r.ok) sfx('alert');
    });
    setPicking(null);
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-[0.2em] text-ash">Abilities</span>
        <span className="text-xs text-ash">{locked ? 'Disabled this round' : me.abilityUsedThisRound ? 'Used this round' : 'One per round'}</span>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {abilities.map((a) => {
          const Icon = ICON[a];
          const allowed = cur.abilitiesAllowed.includes(a);
          const disabled = !allowed || me.charges[a] <= 0 || me.abilityUsedThisRound;
          return (
            <button
              key={a}
              type="button"
              disabled={disabled}
              title={allowed ? ABILITY_INFO[a].description : `${ABILITY_INFO[a].name} is locked in this challenge`}
              onClick={() => (ABILITY_INFO[a].needsTarget ? setPicking(picking === a ? null : a) : fire(a, null))}
              aria-pressed={picking === a}
              className={cx('flex min-h-16 flex-col items-center justify-center rounded-xl border text-xs font-bold transition', disabled ? 'border-ivory/10 text-ash/60' : 'border-ivory/25 hover:border-gold', picking === a && 'border-gold bg-gold/10')}
            >
              <Icon size={20} aria-hidden />
              <span>{ABILITY_INFO[a].name}</span>
              <span className="tabular text-ash">×{me.charges[a]}{a === 'SHIELD' && me.shieldActive ? ' ●' : ''}</span>
            </button>
          );
        })}
      </div>
      {picking && (
        <div className="mt-2 rounded-xl bg-ink-3 p-3">
          <p className="mb-2 text-sm">{ABILITY_INFO[picking].description}</p>
          <div className="flex flex-wrap gap-2">
            {targets.map((p) => <Button key={p.id} variant="ghost" className="!min-h-10 !px-3 text-sm" onClick={() => fire(picking, p.id)}>{p.avatar} {p.name}</Button>)}
          </div>
        </div>
      )}
      {msg && <p role="status" className="mt-2 text-sm text-ash">{msg}</p>}
    </div>
  );
}
