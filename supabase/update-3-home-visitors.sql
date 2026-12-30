-- =====================================================================
-- SplitExPro – UPDATE 3: anonymous website visitors for the admin
-- Counts home-page visits and Quick split uses, also from people with no
-- account. Stores only a random browser id (no IP, no name, no email).
-- Run ONCE in Supabase → SQL Editor → New query → Run.  (Safe to re-run.)
-- =====================================================================

create table if not exists public.site_visits (
  day      date not null default current_date,
  visitor  text not null check (char_length(visitor) between 8 and 64),   -- random id kept in the browser
  page     text not null check (page in ('home', 'login', 'quick_split')),
  hits     int  not null default 1,
  primary key (day, visitor, page)
);
alter table public.site_visits enable row level security;   -- no policies: only through the functions below
revoke all on public.site_visits from anon, authenticated;

-- called by the website, logged in or not
create or replace function public.track_visit(p_visitor text, p_page text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_visitor is null or char_length(p_visitor) not between 8 and 64 or p_visitor !~ '^[A-Za-z0-9_-]+$' then return; end if;
  if p_page not in ('home', 'login', 'quick_split') then return; end if;
  insert into public.site_visits (day, visitor, page) values (current_date, p_visitor, p_page)
  on conflict (day, visitor, page) do update set hits = least(public.site_visits.hits + 1, 1000);
end $$;
revoke execute on function public.track_visit(text, text) from public;
grant  execute on function public.track_visit(text, text) to anon, authenticated;

-- admin numbers, now with website visitors
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; fb bigint := 0;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if to_regclass('storage.objects') is not null then
    execute $q$ select coalesce(sum((metadata->>'size')::bigint),0) from storage.objects where bucket_id in ('receipts','avatars') $q$ into fb;
  end if;
  select jsonb_build_object(
    'users',          (select count(*) from public.profiles where email not like 'deleted-%'),
    'deleted_users',  (select count(*) from public.profiles where email like 'deleted-%'),
    'new_7d',         (select count(*) from public.profiles where created_at >= now() - interval '7 days' and email not like 'deleted-%'),
    'new_30d',        (select count(*) from public.profiles where created_at >= now() - interval '30 days' and email not like 'deleted-%'),
    'active_today',   (select count(distinct user_id) from public.usage_daily where day = current_date),
    'active_7d',      (select count(distinct user_id) from public.usage_daily where day > current_date - 7),
    'active_30d',     (select count(distinct user_id) from public.usage_daily where day > current_date - 30),
    'requests_today', (select coalesce(sum(syncs + writes), 0) from public.usage_daily where day = current_date),
    'requests_30d',   (select coalesce(sum(syncs + writes), 0) from public.usage_daily where day > current_date - 30),
    'writes_30d',     (select coalesce(sum(writes), 0) from public.usage_daily where day > current_date - 30),
    'suspended',      (select count(*) from public.user_flags where suspended),
    'groups',         (select count(*) from public.groups),
    'db_bytes',       pg_database_size(current_database()),
    'files_bytes',    fb,
    'settings',       public.get_public_settings(),
    'visitors_today', (select count(distinct visitor) from public.site_visits where day = current_date),
    'visitors_7d',    (select count(distinct visitor) from public.site_visits where day > current_date - 7),
    'visitors_30d',   (select count(distinct visitor) from public.site_visits where day > current_date - 30),
    'page_views_30d', (select coalesce(sum(hits), 0) from public.site_visits where day > current_date - 30 and page = 'home'),
    'quick_splits_30d',     (select coalesce(sum(hits), 0) from public.site_visits where day > current_date - 30 and page = 'quick_split'),
    'quick_split_people_30d', (select count(distinct visitor) from public.site_visits where day > current_date - 30 and page = 'quick_split'),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'active', coalesce(a.active,0), 'requests', coalesce(a.req,0),
                                                           'visitors', coalesce(v.visitors,0)) order by d), '[]'::jsonb)
              from generate_series(current_date - 29, current_date, interval '1 day') d
              left join (select day, count(distinct user_id) active, sum(syncs + writes) req from public.usage_daily group by day) a on a.day = d::date
              left join (select day, count(distinct visitor) visitors from public.site_visits group by day) v on v.day = d::date)
  ) into r;
  return r;
end $$;
revoke execute on function public.admin_overview() from public, anon;
grant  execute on function public.admin_overview() to authenticated;
