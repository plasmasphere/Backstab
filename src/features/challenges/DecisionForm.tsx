import { useState } from 'react';
import { Avatar, Button, cx } from '../common/ui';
import { initialValues, isComplete } from './specs';
import type { ChoiceOption, DecisionSpec, FieldSpec } from './specs';
import { sfx } from '../../services/audio';

function ChoiceField({ f, value, onChange }: { f: Extract<FieldSpec, { kind: 'choice' }>; value: unknown; onChange: (v: unknown) => void }) {
  const layout = f.layout ?? 'list';
  const grid = layout === 'binary' ? 'grid grid-cols-2 gap-3' : layout === 'grid' ? 'grid grid-cols-2 gap-3 sm:grid-cols-3' : layout === 'players' ? 'grid grid-cols-2 gap-3 sm:grid-cols-3' : 'flex flex-col gap-2';
  return (
    <fieldset>
      <legend className="mb-2 text-base font-semibold text-ivory">{f.label}</legend>
      <div className={grid} role="radiogroup" aria-label={f.label}>
        {f.options.map((o: ChoiceOption) => {
          const on = value === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => {
                sfx('tap');
                onChange(o.value);
              }}
              className={cx(
                'min-h-12 rounded-xl border px-3 py-3 text-left transition active:scale-[0.98]',
                layout === 'binary' && 'text-center text-lg font-bold',
                on ? 'border-gold bg-gold/15 text-ivory' : 'border-ivory/15 bg-ink-3 text-ivory/90 hover:border-ivory/40',
                o.tone === 'danger' && !on && 'hover:border-blood/60',
                o.tone === 'danger' && on && 'border-blood bg-blood/15',
              )}
            >
              <span className="flex items-center gap-2">
                {o.avatar && <Avatar emoji={o.avatar} size="sm" />}
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{o.label}</span>
                  {o.hint && <span className="block text-xs text-ash">{o.hint}</span>}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function NumberField({ f, value, onChange }: { f: Extract<FieldSpec, { kind: 'number' }>; value: number; onChange: (v: number) => void }) {
  const set = (n: number) => onChange(Math.max(f.min, Math.min(f.max, n)));
  return (
    <div>
      <div className="mb-2 text-base font-semibold">{f.label}</div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="ghost" aria-label="Decrease" onClick={() => set(value - 1)} disabled={value <= f.min}>−</Button>
        <div className="tabular min-w-16 text-center text-4xl font-black" aria-live="polite">{value}</div>
        <Button type="button" variant="ghost" aria-label="Increase" onClick={() => set(value + 1)} disabled={value >= f.max}>+</Button>
        <span className="text-sm text-ash">{f.unit ?? ''} <span className="opacity-70">({f.min}–{f.max})</span></span>
      </div>
      {f.max > f.min && (
        <input aria-label={f.label} type="range" min={f.min} max={f.max} value={value} onChange={(e) => set(Number(e.target.value))} className="mt-3 w-full accent-[#F4D35E]" />
      )}
    </div>
  );
}

function AllocField({ f, value, onChange }: { f: Extract<FieldSpec, { kind: 'alloc' }>; value: number[]; onChange: (v: number[]) => void }) {
  const used = value.reduce((a, b) => a + b, 0);
  const left = f.total - used;
  const bump = (i: number, d: number) => {
    const next = value.slice();
    const cur = next[i] ?? 0;
    if (d > 0 && left <= 0) return;
    if (d < 0 && cur <= 0) return;
    next[i] = cur + d;
    onChange(next);
  };
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between"><span className="text-base font-semibold">{f.label}</span><span className="tabular text-sm text-gold">{left} left</span></div>
      <div className="space-y-2">
        {f.slots.map((s, i) => (
          <div key={s} className="flex items-center justify-between rounded-xl bg-ink-3 px-3 py-2">
            <span className="font-semibold">{s}</span>
            <div className="flex items-center gap-3">
              <Button type="button" variant="ghost" className="!min-h-10 !px-4" aria-label={`Fewer troops in ${s}`} onClick={() => bump(i, -1)} disabled={(value[i] ?? 0) <= 0}>−</Button>
              <span className="tabular w-6 text-center text-xl font-black">{value[i] ?? 0}</span>
              <Button type="button" variant="ghost" className="!min-h-10 !px-4" aria-label={`More troops in ${s}`} onClick={() => bump(i, 1)} disabled={left <= 0}>+</Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DecisionForm({ spec, onSubmit, disabled, submitLabel }: { spec: DecisionSpec; onSubmit: (values: Record<string, unknown>) => Promise<string | null> | string | null; disabled?: boolean; submitLabel?: string }) {
  const [values, setValues] = useState<Record<string, unknown>>(() => initialValues(spec));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: unknown) => setValues((x) => ({ ...x, [k]: v }));
  const ok = isComplete(spec, values);
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok || disabled || busy) return;
        setBusy(true);
        void Promise.resolve(onSubmit(values))
          .then((err) => {
            setError(err);
            if (!err) sfx('submit');
          })
          .catch(() => setError('Connection problem. Try again.'))
          .finally(() => setBusy(false));
      }}
    >
      {spec.fields.map((f) => (
        <div key={f.key}>
          {f.kind === 'choice' && <ChoiceField f={f} value={values[f.key]} onChange={(v) => set(f.key, v)} />}
          {f.kind === 'number' && <NumberField f={f} value={values[f.key] as number} onChange={(v) => set(f.key, v)} />}
          {f.kind === 'alloc' && <AllocField f={f} value={values[f.key] as number[]} onChange={(v) => set(f.key, v)} />}
          {f.kind === 'text' && (
            <label className="block">
              <span className="mb-2 block text-base font-semibold">{f.label}</span>
              <input
                type="text"
                value={String(values[f.key] ?? '')}
                maxLength={f.maxLength}
                placeholder={f.placeholder}
                autoComplete="off"
                onChange={(e) => set(f.key, e.target.value)}
                className="h-12 w-full rounded-xl border border-ivory/20 bg-ink-3 px-4 text-base text-ivory placeholder:text-ash focus:border-gold"
              />
              <span className="mt-1 block text-right text-xs text-ash tabular">{String(values[f.key] ?? '').length}/{f.maxLength}</span>
            </label>
          )}
        </div>
      ))}
      {spec.note && <p className="text-sm text-ash">{spec.note}</p>}
      {error && <p role="alert" className="text-sm font-semibold text-blood">{error}</p>}
      <Button type="submit" className="w-full" disabled={!ok || disabled || busy}>{submitLabel ?? spec.submitLabel}</Button>
    </form>
  );
}

/** Human-readable summary of a payload (used for received suggestions). */
export function describePayload(spec: DecisionSpec, payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) return '…';
  const p = payload as Record<string, unknown>;
  return spec.fields
    .map((f) => {
      const v = p[f.key];
      if (f.kind === 'choice') return f.options.find((o) => o.value === v)?.label ?? String(v);
      if (f.kind === 'alloc') return Array.isArray(v) ? v.map((n, i) => `${f.slots[i]} ${n}`).join(', ') : '';
      return String(v);
    })
    .join(' · ');
}
