import { useEffect, useState } from 'react';
import { api, friendly } from './api';
import { sb } from './supabase';
import { Btn, ErrorLine, Spinner } from './ui/Common';
import { parseTimestamp, youtubeId } from './timeline';
import type { Mode, Scene } from './types';

const SAMPLE = JSON.stringify({
  title: 'My Scene', duration_ms: 30000, mode_ids: ['random_chaos'], status: 'draft', rights_status: 'unverified',
  rights_note: 'Who owns this and under what licence?', source_url: '',
  characters: [{ key: 'a', name: 'Hero', description: 'Brave' }, { key: 'b', name: 'Villain', description: 'Loud' }],
  lines: [{ character_key: 'a', start_ms: 1000, end_ms: 5000, text: 'First line' }, { character_key: 'b', start_ms: 6000, end_ms: 10000, text: 'Second line' }],
}, null, 2);

function YouTubeForm({ onSaved, onError }: { onSaved: (m: string) => void; onError: (m: string | null) => void }) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('0:00');
  const [dur, setDur] = useState(60);
  const [modes, setModes] = useState<Mode[]>([]);
  const [mode, setMode] = useState('comedy_chaos');
  const [roles, setRoles] = useState('Lead voice, Second voice, Third voice, Crowd and extras');
  const [official, setOfficial] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void sb().from('dk_modes').select('*').order('sort').then(({ data }) => setModes((data as Mode[] | null) ?? [])); }, []);

  const submit = async () => {
    onError(null);
    const id = youtubeId(url);
    const startSec = parseTimestamp(start);
    const names = roles.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 10);
    if (!id) return onError('That is not a YouTube link.');
    if (startSec === null) return onError('Start time must look like 90 or 1:30.');
    if (!title.trim()) return onError('Give the scene a title.');
    if (dur < 10 || dur > 300) return onError('Duration must be 10 to 300 seconds.');
    if (names.length < 2) return onError('Add at least two roles, separated by commas.');
    if (!official) return onError('Confirm the clip is from the rights holder or an official channel.');
    setBusy(true);
    try {
      let channel = 'the uploader';
      let note = 'Embedding could not be verified from the browser; test it in a room before publishing.';
      try {
        const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`);
        if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error('embed_blocked');
        if (r.ok) { const j = (await r.json()) as { author_name?: string }; channel = j.author_name ?? channel; note = ''; }
      } catch (e) { if ((e as Error).message === 'embed_blocked') { onError('YouTube says this video cannot be embedded, so it cannot be used.'); setBusy(false); return; } }
      const watch = `https://www.youtube.com/watch?v=${id}`;
      await api.saveScene({
        title: title.trim(), movie_title: title.trim(), mode_ids: [mode, 'random_chaos'], description: 'A clip embedded from YouTube. Dub whoever speaks and improvise freely.',
        video_url: watch, poster_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, source_url: watch, video_provider: 'youtube', video_start_ms: startSec * 1000,
        duration_ms: dur * 1000, status: 'draft', rights_status: 'embedded',
        rights_note: `Embedded with the official YouTube player from ${channel}. Muted. No copy is stored.${note ? ' ' + note : ''}`,
        characters: names.map((n, i) => ({ key: `r${i}`, name: n, description: '' })), lines: [],
      });
      onSaved(`Saved "${title.trim()}" as a draft. Publish it from the library.`);
      setUrl(''); setTitle('');
    } catch (e) { onError(friendly(e)); }
    setBusy(false);
  };

  return (
    <section className="dk-card space-y-2 p-4">
      <h2 className="dk-title text-lg">Add from a YouTube link</h2>
      <p className="text-xs text-ash">Only add clips from the film's official channel or the rights holder. The video plays muted through YouTube's own player; nothing is copied.</p>
      <input className="dk-input" placeholder="https://www.youtube.com/watch?v=..." value={url} onChange={(e) => setUrl(e.target.value)} aria-label="YouTube link" />
      <input className="dk-input" placeholder="Scene title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} aria-label="Scene title" />
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-ash">Start at (m:ss)<input className="dk-input" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="space-y-1 text-xs text-ash">Length (seconds)<input className="dk-input" type="number" min={10} max={300} value={dur} onChange={(e) => setDur(Number(e.target.value))} /></label>
      </div>
      <label className="block space-y-1 text-xs text-ash">Game mode
        <select className="dk-input" value={mode} onChange={(e) => setMode(e.target.value)}>{modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
      </label>
      <label className="block space-y-1 text-xs text-ash">Roles (comma separated)<input className="dk-input" value={roles} onChange={(e) => setRoles(e.target.value)} /></label>
      <label className="flex items-start gap-2 text-xs text-ash"><input type="checkbox" checked={official} onChange={(e) => setOfficial(e.target.checked)} className="mt-0.5" /> This video is from the official channel or rights holder.</label>
      <Btn onClick={() => void submit()} disabled={busy}>{busy ? 'Checking' : 'Add as draft'}</Btn>
    </section>
  );
}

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
      <p className="text-sm text-ash">New scenes start as drafts. A scene can only be published once its rights are marked verified (you own it or hold a licence) or it is an official-channel YouTube embed. Do not add footage you have no rights to.</p>
      <ErrorLine text={err} />
      {ok && <p className="rounded-lg bg-emerald-500/15 px-3 py-2 text-sm text-emerald-300">{ok}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        <YouTubeForm onSaved={(m) => { setOk(m); load(); }} onError={setErr} />
        <section className="dk-card space-y-2 p-4">
          <h2 className="dk-title text-lg">Advanced: add or update a scene (JSON)</h2>
          <textarea className="dk-input h-96 font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} aria-label="Scene JSON" spellCheck={false} />
          <Btn onClick={() => void save()}>Save scene</Btn>
        </section>
        <section className="dk-card space-y-2 p-4">
          <h2 className="dk-title text-lg">Library</h2>
          {!scenes ? <Spinner /> : scenes.map((s) => (
            <div key={s.id} className="flex items-center gap-2 rounded-xl bg-black/25 p-2 text-sm">
              <span className="min-w-0 flex-1"><b className="block truncate">{s.title}</b><span className="text-xs text-ash">{s.status} · rights {s.rights_status}{s.video_provider === 'youtube' ? ' · YouTube embed' : ''}</span></span>
              {s.status === 'published'
                ? <Btn variant="ghost" className="!min-h-9 !px-3 !py-1" onClick={() => void setStatus(s, 'draft', s.rights_status)}>Unpublish</Btn>
                : <Btn variant="ghost" className="!min-h-9 !px-3 !py-1" disabled={s.rights_status !== 'verified' && s.rights_status !== 'embedded'} onClick={() => void setStatus(s, 'published', s.rights_status)}>Publish</Btn>}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
