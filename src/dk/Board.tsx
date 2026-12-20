import { useEffect, useState } from 'react';
import { api } from './api';
import { Avatar, Spinner } from './ui/Common';
import type { LeaderRow } from './types';

export function Board() {
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { void api.leaderboard().then(setRows).catch(() => setErr(true)); }, []);
  return (
    <div className="mx-auto max-w-2xl space-y-4 pt-4">
      <h1 className="dk-title text-3xl">Leaderboard</h1>
      <p className="text-sm text-ash">Ranked by category wins, then votes received, then sessions played.</p>
      {err ? <p className="text-blood">Could not load the leaderboard.</p> : !rows ? <Spinner /> : rows.length === 0 ? <p className="dk-card p-6 text-ash">No finished games yet. Be the first on the board.</p> : (
        <ol className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.user_id} className="dk-card flex items-center gap-3 p-3">
              <span className="dk-title w-8 text-center text-xl text-gold">{i + 1}</span>
              <Avatar emoji={r.avatar} />
              <span className="min-w-0 flex-1 truncate font-bold">{r.name}</span>
              <span className="text-right text-xs text-ash"><b className="text-ivory">{r.wins}</b> wins · <b className="text-ivory">{r.votes}</b> votes · {r.sessions} played</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
