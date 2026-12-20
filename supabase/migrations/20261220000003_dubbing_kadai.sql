-- DUBBING KADAI: additive migration. Existing BACKSTAB tables keep working (new columns have defaults).
-- Rollback: supabase/rollback/20261220000003_dubbing_kadai_down.sql

-- ---------- additive columns on existing tables ----------
alter table public.rooms add column if not exists game text not null default 'backstab';
alter table public.rooms add column if not exists mode text;
alter table public.rooms add column if not exists scene_id uuid;
alter table public.rooms add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.rooms add constraint rooms_game_check check (game in ('backstab','dubbing'));
alter table public.room_players add column if not exists ready boolean not null default false;
alter table public.room_players add column if not exists muted boolean not null default false;

-- ---------- new tables ----------
create table public.dk_modes (
  id text primary key,
  name text not null,
  tagline text not null,
  description text not null,
  sort int not null default 0
);

create table public.dk_scenes (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  movie_title text,
  release_year int check (release_year between 1900 and 2100),
  language text not null default 'ta',
  mode_ids text[] not null default '{}',
  description text not null default '',
  video_url text check (video_url is null or video_url ~ '^https://'),
  poster_url text check (poster_url is null or poster_url ~ '^https://'),
  duration_ms int not null check (duration_ms between 10000 and 600000),
  status text not null default 'draft' check (status in ('draft','published','rejected')),
  rights_status text not null default 'unverified' check (rights_status in ('unverified','verified','rejected')),
  rights_note text not null default '',
  source_url text check (source_url is null or source_url ~ '^https?://'),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dk_scene_publish_requires_rights check (status <> 'published' or rights_status = 'verified')
);

create table public.dk_characters (
  id uuid primary key default gen_random_uuid(),
  scene_id uuid not null references public.dk_scenes(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  description text not null default '',
  sort int not null default 0
);
create index dk_characters_scene_idx on public.dk_characters(scene_id, sort);

create table public.dk_lines (
  id uuid primary key default gen_random_uuid(),
  scene_id uuid not null references public.dk_scenes(id) on delete cascade,
  character_id uuid not null references public.dk_characters(id) on delete cascade,
  start_ms int not null check (start_ms >= 0),
  end_ms int not null,
  text text not null check (char_length(text) between 1 and 400),
  sort int not null default 0,
  check (end_ms > start_ms)
);
create index dk_lines_scene_idx on public.dk_lines(scene_id, start_ms);

create table public.dk_sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  scene_id uuid not null references public.dk_scenes(id),
  status text not null default 'live' check (status in ('live','replay','voting','done')),
  starts_at timestamptz not null,
  duration_ms int not null,
  assignments jsonb not null default '{}'::jsonb, -- character_id -> user_id
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index dk_sessions_room_idx on public.dk_sessions(room_id, created_at desc);

create table public.dk_tracks (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.dk_sessions(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null,
  storage_path text not null,
  mime text not null default 'audio/webm',
  offset_ms int not null default 0,
  duration_ms int,
  size_bytes int,
  status text not null default 'uploaded' check (status in ('uploaded','failed')),
  created_at timestamptz not null default now(),
  unique (session_id, user_id)
);
create index dk_tracks_room_idx on public.dk_tracks(room_id);

create table public.dk_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid,
  name text not null,
  body text not null check (char_length(body) between 1 and 300),
  kind text not null default 'chat' check (kind in ('chat','system')),
  created_at timestamptz not null default now()
);
create index dk_messages_room_idx on public.dk_messages(room_id, id);

create table public.dk_votes (
  session_id uuid not null references public.dk_sessions(id) on delete cascade,
  voter_id uuid not null,
  category text not null check (category in ('funniest_voice','best_performance','best_character_match','most_dramatic','unexpected_comedy','crowd_favourite')),
  target_user uuid not null,
  created_at timestamptz not null default now(),
  primary key (session_id, voter_id, category),
  check (voter_id <> target_user)
);

create table public.dk_profiles (
  user_id uuid primary key,
  name text not null,
  avatar text not null,
  updated_at timestamptz not null default now()
);

create table public.dk_admins (user_id uuid primary key, created_at timestamptz not null default now());

-- ---------- RLS ----------
alter table public.dk_modes enable row level security;
alter table public.dk_scenes enable row level security;
alter table public.dk_characters enable row level security;
alter table public.dk_lines enable row level security;
alter table public.dk_sessions enable row level security;
alter table public.dk_tracks enable row level security;
alter table public.dk_messages enable row level security;
alter table public.dk_votes enable row level security;
alter table public.dk_profiles enable row level security;
alter table public.dk_admins enable row level security;

create or replace function public.dk_is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.dk_admins where user_id = auth.uid());
$$;

create or replace function public.dk_scene_visible(p_scene uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.dk_scenes s where s.id = p_scene and (s.status = 'published' or public.dk_is_admin()))
      or exists (select 1 from public.dk_sessions x where x.scene_id = p_scene and public.is_room_member(x.room_id));
$$;

create policy dk_modes_read on public.dk_modes for select to authenticated using (true);
create policy dk_scenes_read on public.dk_scenes for select to authenticated using (public.dk_scene_visible(id));
create policy dk_characters_read on public.dk_characters for select to authenticated using (public.dk_scene_visible(scene_id));
create policy dk_lines_read on public.dk_lines for select to authenticated using (public.dk_scene_visible(scene_id));
create policy dk_sessions_member_read on public.dk_sessions for select to authenticated using (public.is_room_member(room_id));
create policy dk_tracks_member_read on public.dk_tracks for select to authenticated using (public.is_room_member(room_id));
create policy dk_messages_member_read on public.dk_messages for select to authenticated using (public.is_room_member(room_id));
create policy dk_votes_own_read on public.dk_votes for select to authenticated using (voter_id = (select auth.uid()));
create policy dk_profiles_read on public.dk_profiles for select to authenticated using (true);
-- dk_admins: no policy (deny all for clients)

revoke all on public.dk_modes, public.dk_scenes, public.dk_characters, public.dk_lines, public.dk_sessions,
  public.dk_tracks, public.dk_messages, public.dk_votes, public.dk_profiles, public.dk_admins from anon, authenticated;
grant select on public.dk_modes, public.dk_scenes, public.dk_characters, public.dk_lines, public.dk_sessions,
  public.dk_tracks, public.dk_messages, public.dk_votes, public.dk_profiles to authenticated;

-- ---------- storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dk-recordings', 'dk-recordings', false, 15728640,
  array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','audio/x-m4a'])
on conflict (id) do nothing;

-- path format: <room_id>/<session_id>/<user_id>.<ext>
create or replace function public.dk_path_room(p_name text) returns uuid
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return split_part(p_name, '/', 1)::uuid;
  end if;
  return null;
end $$;

create or replace function public.dk_can_write_path(p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.dk_path_room(p_name) is not null
     and public.is_room_member(public.dk_path_room(p_name))
     and split_part(split_part(p_name, '/', 3), '.', 1) = auth.uid()::text;
$$;

create or replace function public.dk_can_read_path(p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.dk_path_room(p_name) is not null and public.is_room_member(public.dk_path_room(p_name));
$$;

create policy dk_rec_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dk-recordings' and public.dk_can_write_path(name));
create policy dk_rec_update on storage.objects for update to authenticated
  using (bucket_id = 'dk-recordings' and public.dk_can_write_path(name))
  with check (bucket_id = 'dk-recordings' and public.dk_can_write_path(name));
create policy dk_rec_select on storage.objects for select to authenticated
  using (bucket_id = 'dk-recordings' and public.dk_can_read_path(name));

-- ---------- RPCs (all writes go through these) ----------
create or replace function public.dk_server_time() returns bigint
language sql stable as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;

create or replace function public.dk_sys_msg(p_room uuid, p_body text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.dk_messages(room_id, user_id, name, body, kind) values (p_room, null, 'Kadai', left(p_body, 300), 'system');
$$;

create or replace function public.dk_create_room(p_name text, p_avatar text, p_mode text default 'random_chaos', p_max int default 10)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid(); v_code text; v_room uuid; tries int := 0;
  alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if not public.check_rate(uid, 4) then raise exception 'rate_limited'; end if;
  p_name := btrim(coalesce(p_name, ''));
  if char_length(p_name) not between 1 and 24 then raise exception 'bad_name'; end if;
  if char_length(coalesce(p_avatar, '')) not between 1 and 32 then raise exception 'bad_avatar'; end if;
  if not exists (select 1 from public.dk_modes where id = p_mode) then raise exception 'bad_mode'; end if;
  p_max := least(greatest(coalesce(p_max, 10), 2), 10);
  loop
    v_code := '';
    for i in 1..5 loop
      v_code := v_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    begin
      insert into public.rooms(code, host_id, max_players, game, mode) values (v_code, uid, p_max, 'dubbing', p_mode) returning id into v_room;
      exit;
    exception when unique_violation then
      tries := tries + 1;
      if tries > 10 then raise exception 'code_generation_failed'; end if;
    end;
  end loop;
  insert into public.room_players(room_id, user_id, name, avatar) values (v_room, uid, p_name, p_avatar);
  insert into public.dk_profiles(user_id, name, avatar) values (uid, p_name, p_avatar)
    on conflict (user_id) do update set name = excluded.name, avatar = excluded.avatar, updated_at = now();
  perform public.dk_sys_msg(v_room, p_name || ' opened the room');
  return jsonb_build_object('room_id', v_room, 'code', v_code);
end $$;

create or replace function public.dk_join_room(p_code text, p_name text, p_avatar text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); r public.rooms; n int; was_member boolean;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if not public.check_rate(uid, 6) then raise exception 'rate_limited'; end if;
  p_name := btrim(coalesce(p_name, ''));
  if char_length(p_name) not between 1 and 24 then raise exception 'bad_name'; end if;
  if char_length(coalesce(p_avatar, '')) not between 1 and 32 then raise exception 'bad_avatar'; end if;
  select * into r from public.rooms where code = upper(btrim(coalesce(p_code, ''))) and game = 'dubbing';
  if r.id is null or r.status = 'closed' then raise exception 'room_not_found'; end if;
  select exists (select 1 from public.room_players where room_id = r.id and user_id = uid) into was_member;
  if not was_member then
    if r.status <> 'lobby' then raise exception 'room_in_progress'; end if;
    select count(*) into n from public.room_players where room_id = r.id;
    if n >= r.max_players then raise exception 'room_full'; end if;
    insert into public.room_players(room_id, user_id, name, avatar) values (r.id, uid, p_name, p_avatar);
    perform public.dk_sys_msg(r.id, p_name || ' joined');
  else
    update public.room_players set name = p_name, avatar = p_avatar, last_seen = now() where room_id = r.id and user_id = uid;
  end if;
  insert into public.dk_profiles(user_id, name, avatar) values (uid, p_name, p_avatar)
    on conflict (user_id) do update set name = excluded.name, avatar = excluded.avatar, updated_at = now();
  return jsonb_build_object('room_id', r.id, 'code', r.code);
end $$;

create or replace function public.dk_leave_room(p_room uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); r public.rooms; nm text; nxt uuid;
begin
  select * into r from public.rooms where id = p_room and game = 'dubbing';
  if r.id is null then return; end if;
  select name into nm from public.room_players where room_id = p_room and user_id = uid;
  if nm is null then return; end if;
  delete from public.room_players where room_id = p_room and user_id = uid;
  perform public.dk_sys_msg(p_room, nm || ' left');
  select user_id into nxt from public.room_players where room_id = p_room order by joined_at limit 1;
  if nxt is null then
    update public.rooms set status = 'closed', updated_at = now() where id = p_room;
  elsif r.host_id = uid then
    update public.rooms set host_id = nxt, updated_at = now() where id = p_room;
    perform public.dk_sys_msg(p_room, 'Host left. A new host was assigned.');
  end if;
end $$;

create or replace function public.dk_kick(p_room uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); nm text;
begin
  if not exists (select 1 from public.rooms where id = p_room and host_id = uid and game = 'dubbing') then raise exception 'host_only'; end if;
  if p_user = uid then raise exception 'cannot_kick_self'; end if;
  select name into nm from public.room_players where room_id = p_room and user_id = p_user;
  if nm is null then return; end if;
  delete from public.room_players where room_id = p_room and user_id = p_user;
  perform public.dk_sys_msg(p_room, nm || ' was removed by the host');
end $$;

create or replace function public.dk_set_muted(p_room uuid, p_user uuid, p_muted boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and host_id = auth.uid() and game = 'dubbing') then raise exception 'host_only'; end if;
  if p_user = auth.uid() then raise exception 'cannot_mute_self'; end if;
  update public.room_players set muted = coalesce(p_muted, true) where room_id = p_room and user_id = p_user;
end $$;

create or replace function public.dk_heartbeat(p_room uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.room_players set last_seen = now() where room_id = p_room and user_id = auth.uid();
$$;

create or replace function public.dk_set_ready(p_room uuid, p_ready boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and status = 'lobby' and game = 'dubbing') then raise exception 'not_in_lobby'; end if;
  update public.room_players set ready = coalesce(p_ready, false) where room_id = p_room and user_id = auth.uid();
end $$;

create or replace function public.dk_update_room(p_room uuid, p_mode text, p_scene uuid, p_max int, p_settings jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not exists (select 1 from public.rooms where id = p_room and host_id = auth.uid() and game = 'dubbing') then raise exception 'host_only'; end if;
  if not exists (select 1 from public.rooms where id = p_room and status = 'lobby') then raise exception 'not_in_lobby'; end if;
  if not exists (select 1 from public.dk_modes where id = p_mode) then raise exception 'bad_mode'; end if;
  if p_scene is not null and not exists (select 1 from public.dk_scenes where id = p_scene and status = 'published') then raise exception 'bad_scene'; end if;
  select count(*) into n from public.room_players where room_id = p_room;
  p_max := least(greatest(coalesce(p_max, 10), 2), 10);
  if p_max < n then raise exception 'max_below_players'; end if;
  update public.rooms set mode = p_mode, scene_id = p_scene, max_players = p_max,
    settings = coalesce(p_settings, '{}'::jsonb), updated_at = now() where id = p_room;
end $$;

create or replace function public.dk_send_message(p_room uuid, p_body text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); nm text; is_muted boolean;
begin
  select name, muted into nm, is_muted from public.room_players where room_id = p_room and user_id = uid;
  if nm is null then raise exception 'not_member'; end if;
  if is_muted then raise exception 'muted'; end if;
  if not public.check_rate(uid, 6) then raise exception 'rate_limited'; end if;
  p_body := btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  if char_length(p_body) not between 1 and 300 then raise exception 'bad_message'; end if;
  insert into public.dk_messages(room_id, user_id, name, body, kind) values (p_room, uid, nm, p_body, 'chat');
end $$;

create or replace function public.dk_start_session(p_room uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid(); r public.rooms; sc public.dk_scenes; v_session uuid;
  players uuid[]; chars uuid[]; asg jsonb := '{}'::jsonb; i int; np int; nc int;
begin
  select * into r from public.rooms where id = p_room and host_id = uid and game = 'dubbing' for update;
  if r.id is null then raise exception 'host_only'; end if;
  if r.status <> 'lobby' then raise exception 'not_in_lobby'; end if;
  select array_agg(user_id order by random()) into players from public.room_players where room_id = p_room;
  np := coalesce(array_length(players, 1), 0);
  if np < 2 then raise exception 'need_two_players'; end if;
  if exists (select 1 from public.room_players where room_id = p_room and user_id <> uid and not ready) then raise exception 'players_not_ready'; end if;
  if r.scene_id is not null then
    select * into sc from public.dk_scenes where id = r.scene_id and status = 'published';
  end if;
  if sc.id is null then
    select * into sc from public.dk_scenes where status = 'published' and coalesce(r.mode, 'random_chaos') = any(mode_ids) order by random() limit 1;
  end if;
  if sc.id is null then
    select * into sc from public.dk_scenes where status = 'published' order by random() limit 1;
  end if;
  if sc.id is null then raise exception 'no_scenes'; end if;
  select array_agg(id order by random()) into chars from public.dk_characters where scene_id = sc.id;
  nc := coalesce(array_length(chars, 1), 0);
  if nc = 0 then raise exception 'scene_has_no_characters'; end if;
  for i in 1..nc loop
    asg := asg || jsonb_build_object(chars[i]::text, players[((i - 1) % np) + 1]::text);
  end loop;
  insert into public.dk_sessions(room_id, scene_id, starts_at, duration_ms, assignments)
    values (p_room, sc.id, clock_timestamp() + interval '8 seconds', sc.duration_ms, asg) returning id into v_session;
  update public.rooms set status = 'playing', scene_id = sc.id, updated_at = now() where id = p_room;
  update public.room_players set ready = false where room_id = p_room;
  perform public.dk_sys_msg(p_room, 'Scene: ' || sc.title || '. Roles are assigned. Get your mic ready!');
  return v_session;
end $$;

create or replace function public.dk_advance_session(p_session uuid, p_from text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid(); s public.dk_sessions; r public.rooms; host_stale boolean; ends timestamptz;
  expected int; got int;
begin
  select * into s from public.dk_sessions where id = p_session for update;
  if s.id is null then raise exception 'not_found'; end if;
  select * into r from public.rooms where id = s.room_id;
  if not public.is_room_member(s.room_id) then raise exception 'not_member'; end if;
  if s.status <> p_from then return s.status; end if; -- already advanced by someone else
  ends := s.starts_at + (s.duration_ms || ' milliseconds')::interval;
  select coalesce(last_seen < now() - interval '30 seconds', true) into host_stale from public.room_players where room_id = r.id and user_id = r.host_id;
  host_stale := coalesce(host_stale, true);
  if s.status = 'live' then
    if clock_timestamp() < ends + interval '3 seconds' then raise exception 'too_early'; end if;
    select count(distinct v) into expected from jsonb_each_text(s.assignments) as e(k, v);
    select count(*) into got from public.dk_tracks where session_id = s.id;
    if got < expected and clock_timestamp() < ends + interval '25 seconds' then raise exception 'waiting_for_uploads'; end if;
    update public.dk_sessions set status = 'replay' where id = s.id;
    return 'replay';
  elsif s.status = 'replay' then
    if uid <> r.host_id and not host_stale then raise exception 'host_only'; end if;
    update public.dk_sessions set status = 'voting' where id = s.id;
    return 'voting';
  elsif s.status = 'voting' then
    if uid <> r.host_id and not host_stale then raise exception 'host_only'; end if;
    update public.dk_sessions set status = 'done', finished_at = now() where id = s.id;
    update public.rooms set status = 'finished', updated_at = now() where id = r.id;
    return 'done';
  end if;
  return s.status;
end $$;

create or replace function public.dk_back_to_lobby(p_room uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.rooms; host_stale boolean;
begin
  select * into r from public.rooms where id = p_room and game = 'dubbing';
  if r.id is null or not public.is_room_member(p_room) then raise exception 'not_member'; end if;
  select coalesce(last_seen < now() - interval '30 seconds', true) into host_stale from public.room_players where room_id = r.id and user_id = r.host_id;
  if auth.uid() <> r.host_id and not coalesce(host_stale, true) then raise exception 'host_only'; end if;
  if r.status not in ('finished', 'playing') then return; end if;
  update public.rooms set status = 'lobby', scene_id = null, updated_at = now() where id = p_room;
  update public.room_players set ready = false where room_id = p_room;
end $$;

create or replace function public.dk_register_track(p_session uuid, p_path text, p_offset_ms int, p_duration_ms int, p_size int, p_mime text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); s public.dk_sessions;
begin
  select * into s from public.dk_sessions where id = p_session;
  if s.id is null or not public.is_room_member(s.room_id) then raise exception 'not_found'; end if;
  if s.status <> 'live' then raise exception 'session_closed'; end if;
  if not exists (select 1 from jsonb_each_text(s.assignments) as e(k, v) where v = uid::text) then raise exception 'not_assigned'; end if;
  if p_path is null or p_path not like (s.room_id::text || '/' || s.id::text || '/' || uid::text || '.%') then raise exception 'bad_path'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'dk-recordings' and name = p_path) then raise exception 'file_missing'; end if;
  insert into public.dk_tracks(session_id, room_id, user_id, storage_path, mime, offset_ms, duration_ms, size_bytes)
    values (s.id, s.room_id, uid, p_path, coalesce(p_mime, 'audio/webm'), greatest(least(coalesce(p_offset_ms, 0), 60000), -60000),
            least(greatest(coalesce(p_duration_ms, 0), 0), 900000), least(greatest(coalesce(p_size, 0), 0), 15728640))
    on conflict (session_id, user_id) do update set storage_path = excluded.storage_path, mime = excluded.mime,
      offset_ms = excluded.offset_ms, duration_ms = excluded.duration_ms, size_bytes = excluded.size_bytes, created_at = now();
end $$;

create or replace function public.dk_cast_vote(p_session uuid, p_category text, p_target uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); s public.dk_sessions;
begin
  select * into s from public.dk_sessions where id = p_session;
  if s.id is null or not public.is_room_member(s.room_id) then raise exception 'not_found'; end if;
  if s.status <> 'voting' then raise exception 'voting_closed'; end if;
  if p_target = uid then raise exception 'no_self_vote'; end if;
  if not exists (select 1 from public.dk_tracks where session_id = s.id and user_id = p_target) then raise exception 'no_such_performance'; end if;
  insert into public.dk_votes(session_id, voter_id, category, target_user) values (s.id, uid, p_category, p_target)
    on conflict (session_id, voter_id, category) do update set target_user = excluded.target_user, created_at = now();
end $$;

create or replace function public.dk_results(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.dk_sessions; out jsonb;
begin
  select * into s from public.dk_sessions where id = p_session;
  if s.id is null or not public.is_room_member(s.room_id) then raise exception 'not_found'; end if;
  if s.status <> 'done' then raise exception 'not_finished'; end if;
  select coalesce(jsonb_object_agg(cat, arr), '{}'::jsonb) into out from (
    select v.category as cat,
           jsonb_agg(jsonb_build_object('user_id', v.target_user, 'name', coalesce(p.name, 'Player'), 'votes', v.n) order by v.n desc) as arr
      from (select category, target_user, count(*) as n from public.dk_votes where session_id = p_session group by 1, 2) v
      left join public.dk_profiles p on p.user_id = v.target_user
     group by v.category) x;
  return out;
end $$;

create or replace function public.dk_leaderboard()
returns table(user_id uuid, name text, avatar text, sessions bigint, votes bigint, wins bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  with done as (select id from public.dk_sessions where status = 'done'),
  v as (select session_id, category, target_user, count(*) as n from public.dk_votes where session_id in (select id from done) group by 1, 2, 3),
  w as (select session_id, category, target_user from (select v.*, rank() over (partition by session_id, category order by n desc) as r from v) z where r = 1),
  t as (select tr.user_id as uid, count(*) as sessions from public.dk_tracks tr where tr.session_id in (select id from done) group by 1)
  select p.user_id, p.name, p.avatar, t.sessions,
         coalesce((select sum(v.n) from v where v.target_user = p.user_id), 0)::bigint as votes,
         coalesce((select count(*) from w where w.target_user = p.user_id), 0)::bigint as wins
    from public.dk_profiles p join t on t.uid = p.user_id
   order by 6 desc, 5 desc, 4 desc, p.name
   limit 25
$$;

create or replace function public.dk_my_stats() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with done as (select id from public.dk_sessions where status = 'done'),
  v as (select session_id, category, target_user, count(*) as n from public.dk_votes where session_id in (select id from done) group by 1, 2, 3),
  w as (select session_id, category, target_user from (select v.*, rank() over (partition by session_id, category order by n desc) as r from v) z where r = 1)
  select jsonb_build_object(
    'sessions', (select count(*) from public.dk_tracks where user_id = auth.uid() and session_id in (select id from done)),
    'votes', coalesce((select sum(n) from v where target_user = auth.uid()), 0),
    'wins', (select count(*) from w where target_user = auth.uid()),
    'by_category', coalesce((select jsonb_object_agg(category, n) from (select category, sum(n) as n from v where target_user = auth.uid() group by 1) c), '{}'::jsonb),
    'is_admin', public.dk_is_admin(),
    'user_id', auth.uid())
$$;

-- Admin: save a scene (draft or published). Publishing requires rights_status = 'verified' (DB constraint).
create or replace function public.dk_admin_save_scene(p_scene jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid; ch jsonb; ln jsonb; keymap jsonb := '{}'::jsonb; c_id uuid; in_use boolean := false; idx int := 0;
begin
  if not public.dk_is_admin() then raise exception 'admin_only'; end if;
  v_id := nullif(p_scene->>'id', '')::uuid;
  if v_id is null then
    insert into public.dk_scenes(title, movie_title, release_year, language, mode_ids, description, video_url, poster_url, duration_ms,
      status, rights_status, rights_note, source_url, created_by)
    values (p_scene->>'title', nullif(p_scene->>'movie_title', ''), nullif(p_scene->>'release_year', '')::int,
      coalesce(p_scene->>'language', 'ta'),
      coalesce(array(select jsonb_array_elements_text(p_scene->'mode_ids')), '{}'),
      coalesce(p_scene->>'description', ''), nullif(p_scene->>'video_url', ''), nullif(p_scene->>'poster_url', ''),
      (p_scene->>'duration_ms')::int, coalesce(p_scene->>'status', 'draft'), coalesce(p_scene->>'rights_status', 'unverified'),
      coalesce(p_scene->>'rights_note', ''), nullif(p_scene->>'source_url', ''), auth.uid())
    returning id into v_id;
  else
    update public.dk_scenes set title = p_scene->>'title', movie_title = nullif(p_scene->>'movie_title', ''),
      release_year = nullif(p_scene->>'release_year', '')::int, language = coalesce(p_scene->>'language', language),
      mode_ids = coalesce(array(select jsonb_array_elements_text(p_scene->'mode_ids')), '{}'),
      description = coalesce(p_scene->>'description', ''), video_url = nullif(p_scene->>'video_url', ''),
      poster_url = nullif(p_scene->>'poster_url', ''), duration_ms = (p_scene->>'duration_ms')::int,
      status = coalesce(p_scene->>'status', status), rights_status = coalesce(p_scene->>'rights_status', rights_status),
      rights_note = coalesce(p_scene->>'rights_note', ''), source_url = nullif(p_scene->>'source_url', ''), updated_at = now()
    where id = v_id;
    if not found then raise exception 'not_found'; end if;
    select exists (select 1 from public.dk_sessions where scene_id = v_id) into in_use;
  end if;
  if not in_use and p_scene ? 'characters' then
    delete from public.dk_characters where scene_id = v_id; -- cascades lines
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

-- Function privileges: authenticated only (Supabase grants EXECUTE to anon by default, so revoke explicitly).
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'dk\_%' escape '\'
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public.dk_sys_msg(uuid, text) from authenticated;
revoke all on function public.dk_path_room(text) from authenticated;

-- ---------- realtime ----------
alter publication supabase_realtime add table public.dk_messages, public.dk_sessions, public.dk_tracks;
alter table public.dk_messages replica identity full;
alter table public.dk_sessions replica identity full;
alter table public.dk_tracks replica identity full;

-- ---------- seed: modes ----------
insert into public.dk_modes(id, name, tagline, description, sort) values
 ('random_chaos', 'RANDOM CHAOS', 'Anything can happen', 'Random scene, random roles.', 1),
 ('mass_dubbing', 'MASS DUBBING', 'Bigger. Louder. Slow motion.', 'Dramatic scenes performed with exaggerated voices.', 2),
 ('comedy_chaos', 'COMEDY CHAOS', 'Improvise anything', 'Ignore the script and invent hilarious dialogue.', 3),
 ('love_failure', 'LOVE FAILURE', 'Heartbreak, but make it funny', 'Emotional and romantic scenes turned into comedy.', 4),
 ('bayam_mode', 'BAYAM MODE', 'Scared and laughing', 'Horror scenes with funny dubbing.', 5),
 ('courtroom_dub', 'COURTROOM DUB', 'Order! Order!', 'Courtroom arguments and unexpected performances.', 6),
 ('historical_epic', 'HISTORICAL EPIC', 'Kings, wars, drama', 'Dramatic period scenes.', 7);

-- ---------- seed: original starter scripts (no third-party footage) ----------
do $seed$
declare sc jsonb; s_id uuid; ch jsonb; ln jsonb; keymap jsonb; c_id uuid; i int;
begin
  for sc in select * from jsonb_array_elements($j$[
  {"title":"Biryani Case: Order in the Court!","modes":["courtroom_dub","comedy_chaos","random_chaos"],"duration":48000,
   "description":"Who ate the last biryani piece? A courtroom sketch for four performers.",
   "chars":[{"k":"judge","n":"Judge Saravanan","d":"Strict, sleepy, secretly loves biryani"},{"k":"vakeel","n":"Vakeel Kannan","d":"Dramatic lawyer who shouts everything"},{"k":"accused","n":"Mani","d":"Accused of stealing the last piece"},{"k":"witness","n":"Paati","d":"Saw everything, remembers nothing"}],
   "lines":[["judge",1000,5000,"Order, order! Case number 420: who ate the last biryani piece?"],["vakeel",6000,11000,"My lord! The leg piece is missing, and the accused has masala on his shirt!"],["accused",12000,16000,"Sir, I swear on my mother, I was only smelling it!"],["witness",17000,22000,"I saw him... or maybe it was the cat. Where are my glasses?"],["vakeel",23000,28000,"Objection! The cat has an alibi. The cat was in Ooty!"],["judge",29000,34000,"Silence! Whoever ate it, the fine is one plate of biryani for the court."],["accused",35000,40000,"Sir, then I am guilty! Please ask for extra raita."],["judge",41000,47000,"Case adjourned until lunch. Dismissed... with leg piece."]]},
  {"title":"The Wedding Invitation","modes":["love_failure","comedy_chaos","random_chaos"],"duration":46000,
   "description":"Five years of love, one wedding card. A heartbreak sketch for four performers.",
   "chars":[{"k":"hero","n":"Karthik","d":"Heartbroken romantic with a lot of dialogues"},{"k":"heroine","n":"Priya","d":"Getting married tomorrow, very calm"},{"k":"friend","n":"Sundar","d":"Useless best friend, only thinks about food"},{"k":"father","n":"Appa","d":"Strict father with a very loud voice"}],
   "lines":[["hero",1000,6000,"Priya! After five years, you send me your wedding card?"],["heroine",7000,11000,"Karthik, the card says bring a gift, not bring a drama."],["friend",12000,16000,"Machan, calm down, at least there is free sappadu."],["father",17000,22000,"Who is this boy shouting in my garden? Call the security!"],["hero",23000,28000,"My heart is breaking, and you are worried about security?"],["heroine",29000,33000,"Karthik, I only invited you because mom said all relatives."],["friend",34000,39000,"Relatives? Machan, we have been downgraded to catering staff."],["hero",40000,45000,"Then I shall serve payasam with a broken heart!"]]},
  {"title":"Midnight Bungalow","modes":["bayam_mode","random_chaos"],"duration":50000,
   "description":"Nobody goes to that bungalow after midnight. A horror-comedy sketch for four performers.",
   "chars":[{"k":"hero","n":"Arjun","d":"Brave on the outside, panicking inside"},{"k":"comedian","n":"Kumar","d":"Afraid of everything, including his friend"},{"k":"ghost","n":"Mohini Akka","d":"Dramatic ghost who only wants her WiFi back"},{"k":"watchman","n":"Thatha","d":"Old watchman who warned everybody"}],
   "lines":[["watchman",1000,6000,"Nobody goes to that bungalow after midnight. Nobody. Even the dogs refuse."],["hero",7000,11000,"Don't worry thatha, I am not afraid of anything."],["comedian",12000,16000,"Machan, I am afraid of everything, including your confidence."],["ghost",17000,23000,"Whooo... who dares to enter my bungalow... and who took my WiFi password?"],["comedian",24000,28000,"Ammaaa! She even knows our WiFi problems!"],["hero",29000,34000,"Ghost madam, we only came for a selfie, please excuse us."],["ghost",35000,41000,"Selfie? Fine. But send me the photo, and fix my router."],["watchman",42000,49000,"I told you. Nobody goes there. Now she has your number."]]},
  {"title":"The Mass Entry","modes":["mass_dubbing","historical_epic","random_chaos"],"duration":45000,
   "description":"One hero, ten thousand rowdies (actually seven). A mass-scene sketch for three performers.",
   "chars":[{"k":"hero","n":"Veera","d":"Unbeatable, walks in slow motion"},{"k":"villain","n":"Bhai","d":"Area boss with a very big mustache"},{"k":"sidekick","n":"Goli","d":"Villain's assistant who tells the truth at the worst time"}],
   "lines":[["villain",1000,6000,"Nobody enters my area without my permission!"],["sidekick",7000,11000,"Boss, someone is walking in slow motion towards us."],["hero",12000,18000,"Permission? I don't ask permission. Even the sunrise asks mine."],["villain",19000,24000,"Ten thousand men are waiting inside!"],["sidekick",25000,29000,"Boss, actually it is only seven, and three are on tea break."],["hero",30000,36000,"Seven or seven thousand, I will finish them before the tea gets cold."],["villain",37000,41000,"Let him come. Goli, switch on the dramatic background music!"],["sidekick",42000,44500,"Boss, the speaker battery is low."]]}
  ]$j$::jsonb) loop
    insert into public.dk_scenes(title, movie_title, language, mode_ids, description, duration_ms, status, rights_status, rights_note)
    values (sc->>'title', 'Original sketch', 'ta', array(select jsonb_array_elements_text(sc->'modes')), sc->>'description',
            (sc->>'duration')::int, 'published', 'verified', 'Original script written for Dubbing Kadai. No third-party footage.')
    returning id into s_id;
    keymap := '{}'::jsonb; i := 0;
    for ch in select * from jsonb_array_elements(sc->'chars') loop
      i := i + 1;
      insert into public.dk_characters(scene_id, name, description, sort) values (s_id, ch->>'n', ch->>'d', i) returning id into c_id;
      keymap := keymap || jsonb_build_object(ch->>'k', c_id);
    end loop;
    i := 0;
    for ln in select * from jsonb_array_elements(sc->'lines') loop
      i := i + 1;
      insert into public.dk_lines(scene_id, character_id, start_ms, end_ms, text, sort)
      values (s_id, (keymap->>(ln->>0))::uuid, (ln->>1)::int, (ln->>2)::int, ln->>3, i);
    end loop;
  end loop;
end $seed$;
