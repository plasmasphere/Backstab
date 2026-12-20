create or replace function public.dk_server_time() returns bigint
language sql stable set search_path = pg_catalog, pg_temp as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;
revoke all on function public.dk_server_time() from public, anon;
grant execute on function public.dk_server_time() to authenticated;
