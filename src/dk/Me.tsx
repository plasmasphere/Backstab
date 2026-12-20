import { useEffect, useState } from 'react';
import { api } from './api';
import { Spinner } from './ui/Common';
import { CATEGORIES } from './types';
import type { MyStats } from './types';

export function Me() {
  const [st, setSt] = useState<MyStats | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { void api.myStats().then(setSt).catch(() => setErr(true)); }, []);
  if (err) return <p className="pt-8 text-center text-blood">Could not load your stats.</p>;
  if (!st) return <Spinner />;
  const tiles = [['Games played', st.sessions], ['Category wins', st.wins], ['Votes received', st.votes]] as const;
  return (
    <div className="mx-auto max-w-2xl space-y-4 pt-4">
      <h1 className="dk-title text-3xl">Your profile</h1>
      <div className="grid grid-cols-3 gap-3">
        {tiles.map(([l, v]) => <div key={l} className="dk-card p-4 text-center"><p className="dk-title text-3xl text-gold">{v}</p><p className="text-xs text-ash">{l}</p></div>)}
      </div>
      <section className="dk-card p-4">
        <h2 className="dk-title mb-2 text-lg">Votes by category</h2>
        {Object.keys(st.by_category).length === 0 ? <p className="text-sm text-ash">Finish a game to collect votes.</p> : (
          <ul className="space-y-1 text-sm">{CATEGORIES.filter((c) => st.by_category[c.id]).map((c) => <li key={c.id} className="flex justify-between"><span>{c.emoji} {c.label}</span><b>{st.by_category[c.id]}</b></li>)}</ul>
        )}
      </section>
      <p className="text-xs text-ash">Your stats are tied to this browser's guest account. Clearing site data creates a new guest.</p>
      {st.is_admin && <a className="dk-btn dk-flame" href="#/admin">Open scene admin</a>}
    </div>
  );
}
