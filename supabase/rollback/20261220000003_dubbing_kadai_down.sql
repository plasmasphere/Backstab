-- Rollback for 20261220000003_dubbing_kadai.sql. Run only with owner approval: it deletes all Dubbing Kadai data.
alter publication supabase_realtime drop table public.dk_messages, public.dk_sessions, public.dk_tracks;
drop policy if exists dk_rec_insert on storage.objects;
drop policy if exists dk_rec_update on storage.objects;
drop policy if exists dk_rec_select on storage.objects;
-- Storage objects/buckets must be removed through the Storage API (not SQL) before dropping the bucket.
drop table if exists public.dk_votes, public.dk_tracks, public.dk_messages, public.dk_sessions, public.dk_lines,
  public.dk_characters, public.dk_scenes, public.dk_modes, public.dk_profiles, public.dk_admins cascade;
drop function if exists public.dk_admin_save_scene(jsonb), public.dk_my_stats(), public.dk_leaderboard(), public.dk_results(uuid),
  public.dk_cast_vote(uuid, text, uuid), public.dk_register_track(uuid, text, int, int, int, text), public.dk_back_to_lobby(uuid),
  public.dk_advance_session(uuid, text), public.dk_start_session(uuid), public.dk_send_message(uuid, text),
  public.dk_update_room(uuid, text, uuid, int, jsonb), public.dk_set_ready(uuid, boolean), public.dk_heartbeat(uuid),
  public.dk_set_muted(uuid, uuid, boolean), public.dk_kick(uuid, uuid), public.dk_leave_room(uuid), public.dk_join_room(text, text, text),
  public.dk_create_room(text, text, text, int), public.dk_sys_msg(uuid, text), public.dk_server_time(), public.dk_can_read_path(text),
  public.dk_can_write_path(text), public.dk_path_room(text), public.dk_scene_visible(uuid), public.dk_is_admin();
alter table public.rooms drop constraint if exists rooms_game_check;
alter table public.rooms drop column if exists game, drop column if exists mode, drop column if exists scene_id, drop column if exists settings;
alter table public.room_players drop column if exists ready, drop column if exists muted;
