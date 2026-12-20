-- Embedded YouTube scenes. Nothing is downloaded or stored: the official YouTube player shows the video, muted,
-- from the rights holder's own channel. Rollback is at the bottom (commented).

alter table public.dk_scenes add column if not exists video_provider text not null default 'file';
alter table public.dk_scenes add column if not exists video_start_ms int not null default 0;
alter table public.dk_scenes add constraint dk_scenes_video_provider_check check (video_provider in ('file', 'youtube'));
alter table public.dk_scenes add constraint dk_scenes_video_start_check check (video_start_ms >= 0 and video_start_ms <= 36000000);

alter table public.dk_scenes drop constraint if exists dk_scenes_rights_status_check;
alter table public.dk_scenes add constraint dk_scenes_rights_status_check check (rights_status in ('unverified', 'verified', 'embedded', 'rejected'));
alter table public.dk_scenes drop constraint if exists dk_scene_publish_requires_rights;
alter table public.dk_scenes add constraint dk_scene_publish_requires_rights check (status <> 'published' or rights_status in ('verified', 'embedded'));
alter table public.dk_scenes add constraint dk_scene_embedded_needs_youtube check (rights_status <> 'embedded' or (video_provider = 'youtube' and video_url ~ '^https://(www\.)?(youtube\.com|youtu\.be)/'));

create or replace function public.dk_admin_save_scene(p_scene jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid; ch jsonb; ln jsonb; keymap jsonb := '{}'::jsonb; c_id uuid; in_use boolean := false; idx int := 0;
begin
  if not public.dk_is_admin() then raise exception 'admin_only'; end if;
  v_id := nullif(p_scene->>'id', '')::uuid;
  if v_id is null then
    insert into public.dk_scenes(title, movie_title, release_year, language, mode_ids, description, video_url, poster_url, duration_ms,
      status, rights_status, rights_note, source_url, video_provider, video_start_ms, created_by)
    values (p_scene->>'title', nullif(p_scene->>'movie_title', ''), nullif(p_scene->>'release_year', '')::int,
      coalesce(p_scene->>'language', 'ta'),
      coalesce(array(select jsonb_array_elements_text(p_scene->'mode_ids')), '{}'),
      coalesce(p_scene->>'description', ''), nullif(p_scene->>'video_url', ''), nullif(p_scene->>'poster_url', ''),
      (p_scene->>'duration_ms')::int, coalesce(p_scene->>'status', 'draft'), coalesce(p_scene->>'rights_status', 'unverified'),
      coalesce(p_scene->>'rights_note', ''), nullif(p_scene->>'source_url', ''),
      coalesce(p_scene->>'video_provider', 'file'), coalesce(nullif(p_scene->>'video_start_ms', '')::int, 0), auth.uid())
    returning id into v_id;
  else
    update public.dk_scenes set title = p_scene->>'title', movie_title = nullif(p_scene->>'movie_title', ''),
      release_year = nullif(p_scene->>'release_year', '')::int, language = coalesce(p_scene->>'language', language),
      mode_ids = coalesce(array(select jsonb_array_elements_text(p_scene->'mode_ids')), '{}'),
      description = coalesce(p_scene->>'description', ''), video_url = nullif(p_scene->>'video_url', ''),
      poster_url = nullif(p_scene->>'poster_url', ''), duration_ms = (p_scene->>'duration_ms')::int,
      status = coalesce(p_scene->>'status', status), rights_status = coalesce(p_scene->>'rights_status', rights_status),
      rights_note = coalesce(p_scene->>'rights_note', ''), source_url = nullif(p_scene->>'source_url', ''),
      video_provider = coalesce(p_scene->>'video_provider', video_provider),
      video_start_ms = coalesce(nullif(p_scene->>'video_start_ms', '')::int, video_start_ms), updated_at = now()
    where id = v_id;
    if not found then raise exception 'not_found'; end if;
    select exists (select 1 from public.dk_sessions where scene_id = v_id) into in_use;
  end if;
  if not in_use and p_scene ? 'characters' then
    delete from public.dk_characters where scene_id = v_id;
    for ch in select * from jsonb_array_elements(p_scene->'characters') loop
      idx := idx + 1;
      insert into public.dk_characters(scene_id, name, description, sort) values (v_id, ch->>'name', coalesce(ch->>'description', ''), idx) returning id into c_id;
      keymap := keymap || jsonb_build_object(ch->>'key', c_id);
    end loop;
    idx := 0;
    for ln in select * from jsonb_array_elements(coalesce(p_scene->'lines', '[]'::jsonb)) loop
      idx := idx + 1;
      insert into public.dk_lines(scene_id, character_id, start_ms, end_ms, text, sort)
      values (v_id, (keymap->>(ln->>'character_key'))::uuid, (ln->>'start_ms')::int, (ln->>'end_ms')::int, ln->>'text', idx);
    end loop;
  end if;
  return v_id;
end $$;
revoke all on function public.dk_admin_save_scene(jsonb) from public, anon;
grant execute on function public.dk_admin_save_scene(jsonb) to authenticated;

-- Seed: four 60-second windows from OFFICIAL channels. Windows were chosen from caption timing only; no dialogue is stored.
-- Each clip was checked with YouTube oEmbed (embedding allowed) and its channel confirmed before being added.
do $seed$
declare c jsonb; s_id uuid; r jsonb;
begin
  for c in select * from jsonb_array_elements($j$[
    {"id":"kmpauTo3zVM","title":"Aanandham: The Unexpected Guest","movie":"Aanandham","channel":"Sun NXT Free Movies","start":236000,"modes":["comedy_chaos","love_failure","random_chaos"],
     "desc":"A family-drama scene from the official Sun NXT Free Movies upload. Dub whoever speaks and improvise freely."},
    {"id":"ny6SFI_YoaU","title":"Aayudham Seivom: Comedy Scene","movie":"Aayudham Seivom","channel":"Ayngaran","start":2000,"modes":["comedy_chaos","random_chaos"],
     "desc":"A comedy scene from the official Ayngaran upload. Dub whoever speaks and improvise freely."},
    {"id":"9d4AG8Z7aVk","title":"Dhilluku Dhuttu: The Haunted Bungalow","movie":"Dhilluku Dhuttu","channel":"Sun NXT","start":101000,"modes":["bayam_mode","comedy_chaos","random_chaos"],
     "desc":"A horror-comedy bungalow scene from the official Sun NXT upload. Dub the scares and the screams."},
    {"id":"LLnYgw9vk4c","title":"Master: The Election Scene","movie":"Master","channel":"Seven Screen Studio","start":432000,"modes":["mass_dubbing","random_chaos"],
     "desc":"A mass scene from the official Seven Screen Studio upload. Make it bigger, louder and slower."}
  ]$j$::jsonb) loop
    insert into public.dk_scenes(title, movie_title, release_year, language, mode_ids, description, video_url, poster_url, duration_ms,
      status, rights_status, rights_note, source_url, video_provider, video_start_ms)
    values (c->>'title', c->>'movie', null, 'ta', array(select jsonb_array_elements_text(c->'modes')), c->>'desc',
      'https://www.youtube.com/watch?v=' || (c->>'id'), 'https://i.ytimg.com/vi/' || (c->>'id') || '/hqdefault.jpg', 60000,
      'published', 'embedded',
      'Embedded with the official YouTube player from the ' || (c->>'channel') || ' channel. Muted. No copy is downloaded or stored. The owner can remove or disable it at any time.',
      'https://www.youtube.com/watch?v=' || (c->>'id'), 'youtube', (c->>'start')::int)
    returning id into s_id;
    insert into public.dk_characters(scene_id, name, description, sort) values
      (s_id, 'Lead voice', 'Dub the main character on screen', 1),
      (s_id, 'Second voice', 'Dub whoever answers the lead', 2),
      (s_id, 'Third voice', 'Jump in with the next character', 3),
      (s_id, 'Crowd and extras', 'Everyone else, plus sound effects', 4);
  end loop;
end $seed$;

-- Rollback (run manually, owner approval):
-- delete from public.dk_scenes where video_provider = 'youtube' and rights_status = 'embedded' and not exists (select 1 from public.dk_sessions s where s.scene_id = dk_scenes.id);
-- alter table public.dk_scenes drop constraint dk_scene_embedded_needs_youtube, drop constraint dk_scenes_video_provider_check, drop constraint dk_scenes_video_start_check;
-- alter table public.dk_scenes drop column video_provider, drop column video_start_ms;
