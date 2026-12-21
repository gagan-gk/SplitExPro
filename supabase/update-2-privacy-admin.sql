-- =====================================================================
-- SplitExPro – UPDATE 2: privacy-safe admin, usage stats, profile photo,
--                        extra sign-up details, suspend user, sign-up switch
-- Already ran schema.sql (+ update-1)?  Run ONLY this file once in
-- Supabase → SQL Editor → New query → Run.   (Safe to re-run.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- A. ADMIN CAN NO LONGER READ ANYONE'S DATA
--    (admin is a normal user for data; admin only gets anonymous numbers)
-- ---------------------------------------------------------------------
create or replace function public.can_see_profile(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select pid = auth.uid() or public.is_friend(pid)
      or exists (select 1 from public.expenses e
                 where (e.paid_by = pid or exists (select 1 from public.expense_shares s where s.expense_id = e.id and s.user_id = pid))
                   and public.can_see_expense(e.id))
$$;

drop policy if exists friendships_select on public.friendships;
create policy friendships_select on public.friendships for select to authenticated
  using (user_id = auth.uid() or friend_id = auth.uid());

drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups for select to authenticated using (public.is_group_member(id));

drop policy if exists groups_delete on public.groups;
create policy groups_delete on public.groups for delete to authenticated using (created_by = auth.uid());

drop policy if exists gm_select on public.group_members;
create policy gm_select on public.group_members for select to authenticated using (public.is_group_member(group_id));

drop policy if exists exp_select on public.expenses;
create policy exp_select on public.expenses for select to authenticated using (public.can_see_expense(id));

drop policy if exists shares_select on public.expense_shares;
create policy shares_select on public.expense_shares for select to authenticated using (public.can_see_expense(expense_id));

drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select to authenticated using (public.can_see_expense(expense_id));

-- ---------------------------------------------------------------------
-- B. PROFILE PHOTO + PRIVATE SIGN-UP DETAILS
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists avatar_url text;
grant update (name, avatar_url) on public.profiles to authenticated;

-- only the user themself can see these (not friends, not admin)
create table if not exists public.profile_private (
  id         uuid primary key references public.profiles(id) on delete cascade,
  phone      text check (char_length(phone) <= 20),
  city       text check (char_length(city) <= 60),
  updated_at timestamptz not null default now()
);
alter table public.profile_private enable row level security;
drop policy if exists pp_own on public.profile_private;
create policy pp_own on public.profile_private for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
revoke all on public.profile_private from anon, authenticated;
grant select, insert, update on public.profile_private to authenticated;

-- ---------------------------------------------------------------------
-- C. APP SETTINGS (sign-ups on/off, announcement banner)
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  key   text primary key,
  value jsonb not null
);
alter table public.app_settings enable row level security;       -- no policies: only via functions below
revoke all on public.app_settings from anon, authenticated;
insert into public.app_settings values ('signups_open', 'true'), ('announcement', '""') on conflict do nothing;

create or replace function public.get_public_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'signups_open', coalesce((select value from public.app_settings where key = 'signups_open'), 'true'::jsonb),
    'announcement', coalesce((select value from public.app_settings where key = 'announcement'), '""'::jsonb))
$$;

-- sign-up: respect the switch, save name + private details
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce((select value from public.app_settings where key = 'signups_open'), 'true'::jsonb) = 'false'::jsonb then
    raise exception 'SIGNUPS_CLOSED: New sign-ups are closed right now.';
  end if;
  insert into public.profiles (id, email, name)
  values (new.id, lower(new.email),
          left(coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1)), 60))
  on conflict (id) do nothing;
  insert into public.profile_private (id, phone, city)
  values (new.id, left(nullif(trim(new.raw_user_meta_data->>'phone'), ''), 20),
                  left(nullif(trim(new.raw_user_meta_data->>'city'), ''), 60))
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- D. USAGE COUNTERS (anonymous stats) + SUSPEND
-- ---------------------------------------------------------------------
create table if not exists public.usage_daily (
  day      date not null default current_date,
  user_id  uuid not null references public.profiles(id) on delete cascade,
  syncs    int  not null default 0,   -- app opened / data refreshed
  writes   int  not null default 0,   -- expenses, payments, comments, groups, friends added/changed
  primary key (day, user_id)
);
create table if not exists public.user_flags (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  suspended  boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.usage_daily enable row level security;          -- no policies: only via functions
alter table public.user_flags  enable row level security;
revoke all on public.usage_daily, public.user_flags from anon, authenticated;

create or replace function public.is_suspended(uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select suspended from public.user_flags where user_id = uid), false)
$$;

-- called by the app each time it syncs data (counts as one request)
create or replace function public.track_sync() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return '{}'::jsonb; end if;
  insert into public.usage_daily (day, user_id, syncs) values (current_date, auth.uid(), 1)
  on conflict (day, user_id) do update set syncs = public.usage_daily.syncs + 1;
  return jsonb_build_object('suspended', public.is_suspended()) || public.get_public_settings();
end $$;

-- every change: block suspended users + count it
create or replace function public.track_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then return coalesce(new, old); end if;            -- SQL editor / system
  if public.is_suspended(me) then raise exception 'SUSPENDED: Your account is suspended. Contact the admin.'; end if;
  -- don't count the internal "touch" update that save_expense does
  if not (TG_OP = 'UPDATE' and TG_TABLE_NAME = 'expenses'
          and (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at')) then
    insert into public.usage_daily (day, user_id, writes) values (current_date, me, 1)
    on conflict (day, user_id) do update set writes = public.usage_daily.writes + 1;
  end if;
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['expenses','comments','groups','group_members','friendships'] loop
    execute format('drop trigger if exists track_write on public.%I', t);
    execute format('create trigger track_write before insert or update on public.%I for each row execute function public.track_write()', t);
  end loop;
end $$;

-- anonymous code shown to admin instead of email/name
create or replace function public.user_code(uid uuid) returns text
language sql immutable as $$ select 'U-' || upper(substr(md5(uid::text), 1, 6)) $$;

create or replace function public.file_bytes(uid uuid) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare b bigint := 0;
begin
  if to_regclass('storage.objects') is not null then
    execute $q$ select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects
                where bucket_id in ('receipts','avatars') and split_part(name, '/', 1) = $1::text $q$
      into b using uid;
  end if;
  return b;
end $$;

create or replace function public.data_bytes(uid uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(pg_column_size(e.*)) from public.expenses e where e.created_by = uid), 0)
       + coalesce((select sum(pg_column_size(s.*)) from public.expense_shares s join public.expenses e on e.id = s.expense_id where e.created_by = uid), 0)
       + coalesce((select sum(pg_column_size(c.*)) from public.comments c where c.user_id = uid), 0)
       + coalesce((select pg_column_size(p.*) from public.profiles p where p.id = uid), 0)
       + coalesce((select pg_column_size(pp.*) from public.profile_private pp where pp.id = uid), 0)
$$;

-- ---------------------------------------------------------------------
-- E. ADMIN FUNCTIONS – numbers only, never names/emails/expenses
-- ---------------------------------------------------------------------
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
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'active', coalesce(a.active,0), 'requests', coalesce(a.req,0)) order by d), '[]'::jsonb)
              from generate_series(current_date - 29, current_date, interval '1 day') d
              left join (select day, count(distinct user_id) active, sum(syncs + writes) req from public.usage_daily group by day) a on a.day = d::date)
  ) into r;
  return r;
end $$;

create or replace function public.admin_users()
returns table (code text, joined date, last_active date, requests_30d bigint, writes_30d bigint,
               data_bytes bigint, file_bytes bigint, suspended boolean, is_admin boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return query
  select public.user_code(p.id), p.created_at::date,
         (select max(u.day) from public.usage_daily u where u.user_id = p.id),
         (select coalesce(sum(u.syncs + u.writes), 0) from public.usage_daily u where u.user_id = p.id and u.day > current_date - 30)::bigint,
         (select coalesce(sum(u.writes), 0) from public.usage_daily u where u.user_id = p.id and u.day > current_date - 30)::bigint,
         public.data_bytes(p.id), public.file_bytes(p.id), public.is_suspended(p.id), p.is_admin
  from public.profiles p
  where p.email not like 'deleted-%'
  order by p.created_at desc;
end $$;

create or replace function public.admin_set_suspended(p_code text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  select id into uid from public.profiles where public.user_code(id) = upper(trim(p_code));
  if uid is null then raise exception 'No user with code %', p_code; end if;
  if uid = auth.uid() then raise exception 'You cannot suspend yourself'; end if;
  if (select is_admin from public.profiles where id = uid) then raise exception 'You cannot suspend another admin'; end if;
  insert into public.user_flags (user_id, suspended, updated_at) values (uid, p_on, now())
  on conflict (user_id) do update set suspended = p_on, updated_at = now();
end $$;

create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if p_key not in ('signups_open', 'announcement') then raise exception 'Unknown setting'; end if;
  insert into public.app_settings values (p_key, p_value) on conflict (key) do update set value = p_value;
end $$;

-- ---------------------------------------------------------------------
-- F. DELETE MY ACCOUNT – also wipe photo + private details
-- ---------------------------------------------------------------------
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  me  uuid := auth.uid();
  g   record;
  nxt uuid;
begin
  if me is null then raise exception 'Not logged in'; end if;
  for g in select gm.group_id, gr.name from public.group_members gm
           join public.groups gr on gr.id = gm.group_id where gm.user_id = me loop
    if abs(public.group_balance(g.group_id, me)) >= 0.01 then
      raise exception 'Settle up in "%" first, then delete your account.', g.name;
    end if;
  end loop;
  if exists (
    select 1 from (
      select s.user_id as other, s.owed as v
        from public.expenses e join public.expense_shares s on s.expense_id = e.id
       where e.group_id is null and e.deleted_at is null and e.paid_by = me and s.user_id <> me
      union all
      select e.paid_by, -s.owed
        from public.expenses e join public.expense_shares s on s.expense_id = e.id
       where e.group_id is null and e.deleted_at is null and s.user_id = me and e.paid_by <> me
    ) t group by other having abs(sum(v)) >= 0.01
  ) then
    raise exception 'Settle up with your friends first (non-group expenses), then delete your account.';
  end if;
  for g in select id from public.groups where created_by = me loop
    select user_id into nxt from public.group_members
     where group_id = g.id and user_id <> me order by joined_at limit 1;
    if nxt is null then delete from public.groups where id = g.id;
    else update public.groups set created_by = nxt where id = g.id; end if;
  end loop;
  delete from public.group_members   where user_id = me;
  delete from public.friendships     where user_id = me or friend_id = me;
  delete from public.comments        where user_id = me;
  delete from public.profile_private where id = me;
  delete from public.usage_daily     where user_id = me;
  if to_regclass('storage.objects') is not null then
    execute $q$ delete from storage.objects where bucket_id = 'avatars' and split_part(name, '/', 1) = $1::text $q$ using me;
  end if;
  update public.profiles
     set name = 'Deleted user', email = 'deleted-' || me::text || '@deleted.invalid', is_admin = false, avatar_url = null
   where id = me;
  delete from auth.users where id = me;
end $$;

-- ---------------------------------------------------------------------
-- G. STORAGE: public avatars bucket (own folder only), receipts without admin
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('avatars', 'avatars', true, 2097152, array['image/jpeg','image/png','image/webp'])
    on conflict (id) do nothing;

    drop policy if exists avatars_insert on storage.objects;
    create policy avatars_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
    drop policy if exists avatars_update on storage.objects;
    create policy avatars_update on storage.objects for update to authenticated
      using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
    drop policy if exists avatars_delete on storage.objects;
    create policy avatars_delete on storage.objects for delete to authenticated
      using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

    drop policy if exists receipts_read on storage.objects;
    create policy receipts_read on storage.objects for select to authenticated
      using (bucket_id = 'receipts' and (
        (storage.foldername(name))[1] = auth.uid()::text
        or exists (select 1 from public.expenses e where e.receipt_path = name and public.can_see_expense(e.id))));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- H. PERMISSIONS FOR THE NEW FUNCTIONS
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['track_sync()','admin_overview()','admin_users()',
    'admin_set_suspended(text,boolean)','admin_set_setting(text,jsonb)','delete_my_account()',
    'can_see_profile(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- internal helpers: not callable from the app
  foreach f in array array['is_suspended(uuid)','file_bytes(uuid)','data_bytes(uuid)','user_code(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;
revoke execute on function public.get_public_settings() from public;
grant  execute on function public.get_public_settings() to anon, authenticated;   -- login screen needs it
revoke execute on function public.track_write() from public, anon, authenticated;
