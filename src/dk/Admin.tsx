import { useEffect, useState } from 'react';
import { api, friendly } from './api';
import { sb } from './supabase';
import { Btn, ErrorLine, Spinner } from './ui/Common';
import type { Scene } from './types';

const SAMPLE = JSON.stringify({
  title: 'My Scene', duration_ms: 30000, mode_ids: ['random_chaos'], status: 'draft', rights_status: 'unverified',
  rights_note: 'Who owns this and under what licence?', source_url: '',
  characters: [{ key: 'a', name: 'Hero', description: 'Brave' }, { key: 'b', name: 'Villain', description: 'Loud' }],
  lines: [{ character_key: 'a', start_ms: 1000, end_ms: 5000, text: 'First line' }, { character_key: 'b', start_ms: 6000, end_ms: 10000, text: 'Second line' }],
}, null, 2);

export function Admin() {
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [json, setJson] = useState(SAMPLE);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = () => void sb().from('dk_scenes').select('*').order('created_at', { ascending: false }).then(({ data }) => setScenes((data as Scene[] | null) ?? []));
  useEffect(() => { void api.myStats().then((s) => { setAdmin(s.is_admin); if (s.is_admin) load(); }).catch(() => setAdmin(false)); }, []);

  if (admin === null) return <Spinner />;
  if (!admin) return <p className="dk-card mx-auto mt-10 max-w-md p-6 text-center text-ash">Scene admin is for administrators only.</p>;

  const save = async () => {
    setErr(null); setOk(null);
    try { const id = await api.saveScene(JSON.parse(json) as Record<string, unknown>); setOk(`Saved scene ${id}`); load(); }
    catch (e) { setErr(e instanceof SyntaxError ? 'That is not valid JSON.' : friendly(e)); }
  };
  const setStatus = async (s: Scene, status: Scene['status'], rights: Scene['rights_status']) => {
    setErr(null);
    try {
      const [{ data: ch }, { data: ln }] = await Promise.all([
        sb().from('dk_characters').select('*').eq('scene_id', s.id).order('sort'),
        sb().from('dk_lines').select('*').eq('scene_id', s.id).order('start_ms'),
      ]);
      await api.saveScene({ ...s, status, rights_status: rights, characters: undefined, lines: undefined, id: s.id });
      void ch; void ln; load();
    } catch (e) { setErr(friendly(e)); }
  };

  return (
    <div className="space-y-5 pt-4">
      <h1 className="dk-title text-3xl">Scene admin</h1>
      <p className="text-sm text-ash">New scenes start as drafts with unverified rights. A scene can only be published after its rights are marked verified (you are confirming you own it or hold a licence). Footage you do not have rights to must not be added.</p>
      <ErrorLine text={err} />
      {ok && <p className="rounded-lg bg-emerald-500/15 px-3 py-2 text-sm text-emerald-300">{ok}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="dk-card space-y-2 p-4">
          <h2 className="dk-title text-lg">Add or update a scene</h2>
          <textarea className="dk-input h-96 font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} aria-label="Scene JSON" spellCheck={false} />
          <Btn onClick={() => void save()}>Save scene</Btn>
        </section>
        <section className="dk-card space-y-2 p-4">
          <h2 className="dk-title text-lg">Library</h2>
          {!scenes ? <Spinner /> : scenes.map((s) => (
            <div key={s.id} className="flex items-center gap-2 rounded-xl bg-black/25 p-2 text-sm">
              <span className="min-w-0 flex-1"><b className="block truncate">{s.title}</b><span className="text-xs text-ash">{s.status} · rights {s.rights_status}</span></span>
              {s.status === 'published'
                ? <Btn variant="ghost" className="!min-h-9 !px-3 !py-1" onClick={() => void setStatus(s, 'draft', s.rights_status)}>Unpublish</Btn>
                : <Btn variant="ghost" className="!min-h-9 !px-3 !py-1" disabled={s.rights_status !== 'verified'} onClick={() => void setStatus(s, 'published', 'verified')}>Publish</Btn>}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
