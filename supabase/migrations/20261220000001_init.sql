-- BACKSTAB online schema. All writes happen through the `game` Edge Function
-- (service role). Clients can only READ rows they are entitled to.

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{5}$'),
  host_id uuid not null,
  status text not null default 'lobby' check (status in ('lobby','playing','finished','closed')),
  max_players int not null default 10 check (max_players between 2 and 10),
  match_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.room_players (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null,
  name text not null check (char_length(name) between 1 and 24),
  avatar text not null check (char_length(avatar) between 1 and 32),
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_players_user_idx on public.room_players(user_id);

-- Full authoritative state (contains secrets). NO client policy: service role only.
create table public.matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  state jsonb not null,
  version int not null default 1,
  phase text not null,
  phase_deadline timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index matches_room_idx on public.matches(room_id);

-- Per-player redacted view (the ONLY match data a client can read).
create table public.player_views (
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null,
  version int not null,
  view jsonb not null,
  server_now bigint not null,
  updated_at timestamptz not null default now(),
  primary key (match_id, user_id)
);

-- Durable history written at match end.
create table public.match_history (
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null,
  name text not null,
  rank int not null,
  score int not null,
  coins int not null,
  total int not null,
  objective text not null,
  objective_completed boolean not null,
  won boolean not null,
  player_count int not null,
  played_at timestamptz not null default now(),
  primary key (match_id, user_id)
);

create table public.rate_limits (
  user_id uuid not null,
  bucket bigint not null,
  hits int not null default 0,
  primary key (user_id, bucket)
);

-- Membership helper (security definer avoids recursive RLS).
create or replace function public.is_room_member(p_room uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.room_players where room_id = p_room and user_id = auth.uid());
$$;
revoke all on function public.is_room_member(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;

-- Atomic fixed-window rate limiter (service role only).
create or replace function public.check_rate(p_user uuid, p_max int, p_window_secs int default 10)
returns boolean language plpgsql security definer set search_path = public as $$
declare b bigint := floor(extract(epoch from now()) / p_window_secs); n int;
begin
  insert into public.rate_limits(user_id, bucket, hits) values (p_user, b, 1)
  on conflict (user_id, bucket) do update set hits = public.rate_limits.hits + 1
  returning hits into n;
  delete from public.rate_limits where bucket < b - 6;
  return n <= p_max;
end $$;
revoke all on function public.check_rate(uuid, int, int) from public, anon, authenticated;
grant execute on function public.check_rate(uuid, int, int) to service_role;

alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.matches enable row level security;
alter table public.player_views enable row level security;
alter table public.match_history enable row level security;
alter table public.rate_limits enable row level security;

create policy rooms_member_read on public.rooms for select to authenticated using (public.is_room_member(id));
create policy room_players_member_read on public.room_players for select to authenticated using (public.is_room_member(room_id));
create policy player_views_own_read on public.player_views for select to authenticated using (user_id = (select auth.uid()));
create policy match_history_own_read on public.match_history for select to authenticated using (user_id = (select auth.uid()));
-- matches / rate_limits: intentionally no policies (deny all for clients).

revoke all on all tables in schema public from anon, authenticated;
grant select on public.rooms, public.room_players, public.player_views, public.match_history to authenticated;

alter publication supabase_realtime add table public.rooms, public.room_players, public.player_views;
alter table public.rooms replica identity full;
alter table public.room_players replica identity full;
alter table public.player_views replica identity full;
