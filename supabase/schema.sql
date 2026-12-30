-- =====================================================================
-- SplitExPro v2 (Splitwise-style) – Supabase database setup
-- Run ONCE in: Supabase Dashboard → SQL Editor → New query → Run
-- Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key,          -- = auth.users.id (no FK so "Deleted user" can stay on old expenses)
  email       text not null,
  name        text not null default '' check (char_length(name) <= 60),
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);
create unique index if not exists profiles_email_idx on public.profiles (lower(email));

-- stored in both directions (A→B and B→A)
create table if not exists public.friendships (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  friend_id   uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

create table if not exists public.groups (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(name) between 1 and 80),
  emoji          text not null default '👥',
  created_by     uuid references public.profiles(id) on delete set null,
  simplify_debts boolean not null default true,
  join_code      text not null unique
                 default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  created_at     timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id   uuid not null references public.groups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- kind = 'expense' (a bill) or 'payment' (settle up: paid_by → the one share user)
create table if not exists public.expenses (
  id            uuid primary key default gen_random_uuid(),
  group_id      uuid references public.groups(id) on delete cascade,   -- null = between friends, no group
  kind          text not null default 'expense' check (kind in ('expense','payment')),
  description   text not null check (char_length(description) between 1 and 120),
  amount        numeric(12,2) not null check (amount > 0),
  category      text not null default 'general',
  spent_on      date not null default current_date,
  paid_by       uuid not null references public.profiles(id),
  split_type    text not null default 'equal' check (split_type in ('equal','exact','percent','shares')),
  notes         text not null default '' check (char_length(notes) <= 2000),
  receipt_path  text,
  created_by    uuid references public.profiles(id) on delete set null,
  updated_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  deleted_by    uuid references public.profiles(id) on delete set null
);

-- how much each person owes for an expense ("input" = what was typed: %, shares, exact)
create table if not exists public.expense_shares (
  expense_id  uuid not null references public.expenses(id) on delete cascade,
  user_id     uuid not null references public.profiles(id),
  owed        numeric(12,2) not null check (owed >= 0),
  input       numeric(12,4),
  primary key (expense_id, user_id)
);

create table if not exists public.comments (
  id          uuid primary key default gen_random_uuid(),
  expense_id  uuid not null references public.expenses(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  body        text not null check (char_length(body) between 1 and 1000),
  created_at  timestamptz not null default now()
);

create index if not exists gm_user_idx      on public.group_members(user_id);
create index if not exists exp_group_idx    on public.expenses(group_id);
create index if not exists exp_paid_idx     on public.expenses(paid_by);
create index if not exists share_user_idx   on public.expense_shares(user_id);
create index if not exists comments_exp_idx on public.comments(expense_id);

-- ---------------------------------------------------------------------
-- 2. PROFILE ON SIGN-UP
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, lower(new.email),
          coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

insert into public.profiles (id, email, name)
select id, lower(email), split_part(email, '@', 1) from auth.users
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 3. HELPERS (used by security rules)
-- ---------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.is_group_member(gid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = auth.uid())
$$;

-- "friend" = explicit friend OR someone you share a group with
create or replace function public.is_friend(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friendships where user_id = auth.uid() and friend_id = uid)
      or exists (select 1 from public.group_members a join public.group_members b on a.group_id = b.group_id
                 where a.user_id = auth.uid() and b.user_id = uid)
$$;

create or replace function public.can_see_expense(eid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.expenses e
    where e.id = eid and (
      (e.group_id is not null and public.is_group_member(e.group_id))
      or (e.group_id is null and (
            e.paid_by = auth.uid() or e.created_by = auth.uid()
            or exists (select 1 from public.expense_shares s where s.expense_id = e.id and s.user_id = auth.uid())))
    ))
$$;

-- someone who appears in an expense you can see (e.g. a former group member)
create or replace function public.can_see_profile(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select pid = auth.uid() or public.is_friend(pid) or public.is_admin()
      or exists (select 1 from public.expenses e
                 where (e.paid_by = pid or exists (select 1 from public.expense_shares s where s.expense_id = e.id and s.user_id = pid))
                   and public.can_see_expense(e.id))
$$;

-- my net balance inside one group (positive = others owe me)
create or replace function public.group_balance(gid uuid, uid uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(amount) from public.expenses where group_id = gid and paid_by = uid and deleted_at is null), 0)
       - coalesce((select sum(s.owed) from public.expense_shares s join public.expenses e on e.id = s.expense_id
                   where e.group_id = gid and s.user_id = uid and e.deleted_at is null), 0)
$$;

-- ---------------------------------------------------------------------
-- 4. ACTIONS (the app calls these)
-- ---------------------------------------------------------------------
create or replace function public.add_friend_by_email(p_email text) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  select * into p from public.profiles where email = lower(trim(p_email));
  if not found then raise exception 'NOT_FOUND: No SplitExPro account with this email yet. Ask them to sign up first.'; end if;
  if p.id = auth.uid() then raise exception 'That is your own email'; end if;
  insert into public.friendships values (auth.uid(), p.id, now()), (p.id, auth.uid(), now()) on conflict do nothing;
  p.is_admin := false;
  return p;
end $$;

create or replace function public.remove_friend(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.friendships
   where (user_id = auth.uid() and friend_id = p_user) or (user_id = p_user and friend_id = auth.uid());
end $$;

create or replace function public.create_group(p_name text, p_emoji text default '👥') returns public.groups
language plpgsql security definer set search_path = public as $$
declare g public.groups;
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  insert into public.groups (name, emoji, created_by) values (trim(p_name), coalesce(nullif(p_emoji,''),'👥'), auth.uid())
  returning * into g;
  insert into public.group_members (group_id, user_id) values (g.id, auth.uid());
  return g;
end $$;

create or replace function public.add_group_member(p_group uuid, p_email text) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if not public.is_group_member(p_group) then raise exception 'You are not in this group'; end if;
  select * into p from public.profiles where email = lower(trim(p_email));
  if not found then raise exception 'NOT_FOUND: No SplitExPro account with this email yet. Ask them to sign up first, or share the group invite link.'; end if;
  insert into public.group_members (group_id, user_id) values (p_group, p.id) on conflict do nothing;
  p.is_admin := false;
  return p;
end $$;

create or replace function public.join_group(p_code text) returns public.groups
language plpgsql security definer set search_path = public as $$
declare g public.groups;
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  select * into g from public.groups where join_code = upper(trim(p_code));
  if not found then raise exception 'Invalid invite code'; end if;
  insert into public.group_members (group_id, user_id) values (g.id, auth.uid()) on conflict do nothing;
  return g;
end $$;

create or replace function public.remove_group_member(p_group uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_group_member(p_group) then raise exception 'You are not in this group'; end if;
  if p_user <> auth.uid() and not exists (select 1 from public.groups where id = p_group and created_by = auth.uid()) then
    raise exception 'Only the group creator can remove other people';
  end if;
  if abs(public.group_balance(p_group, p_user)) >= 0.01 then
    raise exception 'Balance is not settled. Settle up first, then remove.';
  end if;
  delete from public.group_members where group_id = p_group and user_id = p_user;
end $$;

create or replace function public.regenerate_join_code(p_group uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  update public.groups set join_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
   where id = p_group and public.is_group_member(p_group)
  returning join_code into c;
  if c is null then raise exception 'You are not in this group'; end if;
  return c;
end $$;

-- create or edit an expense / payment together with its shares (all-or-nothing)
create or replace function public.save_expense(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id     uuid := nullif(p->>'id','')::uuid;
  v_group  uuid := nullif(p->>'group_id','')::uuid;
  v_kind   text := coalesce(nullif(p->>'kind',''), 'expense');
  v_amount numeric(12,2) := round((p->>'amount')::numeric, 2);
  v_payer  uuid := (p->>'paid_by')::uuid;
  v_sum    numeric;
  v_cnt    int;
  s        jsonb;
  me       uuid := auth.uid();
begin
  if me is null then raise exception 'Not logged in'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be more than 0'; end if;
  if jsonb_typeof(p->'shares') <> 'array' or jsonb_array_length(p->'shares') = 0 then
    raise exception 'Choose who this is split with';
  end if;

  select coalesce(sum(round((x->>'owed')::numeric, 2)), 0), count(*) into v_sum, v_cnt
    from jsonb_array_elements(p->'shares') x;
  if abs(v_sum - v_amount) > 0.05 then
    raise exception 'Split (%) does not add up to the total (%)', v_sum, v_amount;
  end if;
  if (select count(distinct x->>'user_id') from jsonb_array_elements(p->'shares') x) <> v_cnt then
    raise exception 'Same person twice in the split';
  end if;

  if v_kind = 'payment' and (v_cnt <> 1 or (p->'shares'->0->>'user_id')::uuid = v_payer) then
    raise exception 'A payment goes from one person to one other person';
  end if;

  -- who may be in it
  if v_group is not null then
    if not public.is_group_member(v_group) then raise exception 'You are not in this group'; end if;
    if not exists (select 1 from public.group_members where group_id = v_group and user_id = v_payer) then
      raise exception 'Payer is not in this group';
    end if;
    if exists (select 1 from jsonb_array_elements(p->'shares') x
               where not exists (select 1 from public.group_members gm
                                 where gm.group_id = v_group and gm.user_id = (x->>'user_id')::uuid)) then
      raise exception 'Everyone in the split must be in the group';
    end if;
  else
    if v_payer <> me and not public.is_friend(v_payer) then raise exception 'Payer must be you or a friend'; end if;
    if exists (select 1 from jsonb_array_elements(p->'shares') x
               where (x->>'user_id')::uuid <> me and not public.is_friend((x->>'user_id')::uuid)) then
      raise exception 'You can only split with your friends';
    end if;
    if v_payer <> me and not exists (select 1 from jsonb_array_elements(p->'shares') x where (x->>'user_id')::uuid = me) then
      raise exception 'You must be part of this expense';
    end if;
  end if;

  if v_id is null then
    insert into public.expenses (group_id, kind, description, amount, category, spent_on, paid_by,
                                 split_type, notes, receipt_path, created_by, updated_by)
    values (v_group, v_kind, trim(coalesce(nullif(p->>'description',''), case when v_kind='payment' then 'Payment' end)),
            v_amount, coalesce(nullif(p->>'category',''),'general'),
            coalesce(nullif(p->>'spent_on','')::date, current_date), v_payer,
            coalesce(nullif(p->>'split_type',''),'equal'), coalesce(p->>'notes',''),
            nullif(p->>'receipt_path',''), me, me)
    returning id into v_id;
  else
    if not public.can_see_expense(v_id) then raise exception 'Expense not found'; end if;
    update public.expenses set
      group_id = v_group, kind = v_kind,
      description = trim(coalesce(nullif(p->>'description',''), description)),
      amount = v_amount, category = coalesce(nullif(p->>'category',''),'general'),
      spent_on = coalesce(nullif(p->>'spent_on','')::date, spent_on), paid_by = v_payer,
      split_type = coalesce(nullif(p->>'split_type',''),'equal'), notes = coalesce(p->>'notes',''),
      receipt_path = nullif(p->>'receipt_path',''), updated_by = me, updated_at = now(),
      deleted_at = null, deleted_by = null
    where id = v_id;
    delete from public.expense_shares where expense_id = v_id;
  end if;

  for s in select * from jsonb_array_elements(p->'shares') loop
    insert into public.expense_shares (expense_id, user_id, owed, input)
    values (v_id, (s->>'user_id')::uuid, round((s->>'owed')::numeric, 2), nullif(s->>'input','')::numeric);
  end loop;
  -- keep the expense row "touched" last so listeners reload after shares exist
  update public.expenses set updated_at = now() where id = v_id;
  return v_id;
end $$;

create or replace function public.delete_expense(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_see_expense(p_id) then raise exception 'Expense not found'; end if;
  update public.expenses set deleted_at = now(), deleted_by = auth.uid(), updated_at = now() where id = p_id;
end $$;

create or replace function public.restore_expense(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_see_expense(p_id) then raise exception 'Expense not found'; end if;
  update public.expenses set deleted_at = null, deleted_by = null, updated_by = auth.uid(), updated_at = now() where id = p_id;
end $$;

-- delete my account (balances must be settled first)
alter table public.profiles drop constraint if exists profiles_id_fkey;

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  me  uuid := auth.uid();
  g   record;
  nxt uuid;
begin
  if me is null then raise exception 'Not logged in'; end if;

  -- 1. every group balance must be settled
  for g in select gm.group_id, gr.name from public.group_members gm
           join public.groups gr on gr.id = gm.group_id where gm.user_id = me loop
    if abs(public.group_balance(g.group_id, me)) >= 0.01 then
      raise exception 'Settle up in "%" first, then delete your account.', g.name;
    end if;
  end loop;

  -- 2. every non-group balance must be settled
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

  -- 3. groups I created: hand over to the longest member, or delete if I'm alone
  for g in select id from public.groups where created_by = me loop
    select user_id into nxt from public.group_members
     where group_id = g.id and user_id <> me order by joined_at limit 1;
    if nxt is null then
      delete from public.groups where id = g.id;
    else
      update public.groups set created_by = nxt where id = g.id;
    end if;
  end loop;

  -- 4. remove memberships, friendships, my comments
  delete from public.group_members where user_id = me;
  delete from public.friendships   where user_id = me or friend_id = me;
  delete from public.comments      where user_id = me;

  -- 5. keep old (settled) expenses readable as "Deleted user", forget the email
  update public.profiles
     set name = 'Deleted user', email = 'deleted-' || me::text || '@deleted.invalid', is_admin = false
   where id = me;

  -- 6. remove the login itself
  delete from auth.users where id = me;
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant  execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.friendships    enable row level security;
alter table public.groups         enable row level security;
alter table public.group_members  enable row level security;
alter table public.expenses       enable row level security;
alter table public.expense_shares enable row level security;
alter table public.comments       enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (public.can_see_profile(id));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists friendships_select on public.friendships;
create policy friendships_select on public.friendships for select to authenticated
  using (user_id = auth.uid() or friend_id = auth.uid() or public.is_admin());

drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups for select to authenticated
  using (public.is_group_member(id) or public.is_admin());
drop policy if exists groups_update on public.groups;
create policy groups_update on public.groups for update to authenticated
  using (public.is_group_member(id)) with check (public.is_group_member(id));
drop policy if exists groups_delete on public.groups;
create policy groups_delete on public.groups for delete to authenticated
  using (created_by = auth.uid() or public.is_admin());

drop policy if exists gm_select on public.group_members;
create policy gm_select on public.group_members for select to authenticated
  using (public.is_group_member(group_id) or public.is_admin());

drop policy if exists exp_select on public.expenses;
create policy exp_select on public.expenses for select to authenticated
  using (public.can_see_expense(id) or public.is_admin());

drop policy if exists shares_select on public.expense_shares;
create policy shares_select on public.expense_shares for select to authenticated
  using (public.can_see_expense(expense_id) or public.is_admin());

drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select to authenticated
  using (public.can_see_expense(expense_id) or public.is_admin());
drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments for insert to authenticated
  with check (user_id = auth.uid() and public.can_see_expense(expense_id));
drop policy if exists comments_delete on public.comments;
create policy comments_delete on public.comments for delete to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 6. API GRANTS (logged-in users only; writes to money tables only via functions)
-- ---------------------------------------------------------------------
revoke all on public.profiles, public.friendships, public.groups, public.group_members,
              public.expenses, public.expense_shares, public.comments from anon, authenticated;

grant usage on schema public to authenticated;
grant select on public.profiles, public.friendships, public.groups, public.group_members,
                public.expenses, public.expense_shares, public.comments to authenticated;
grant update (name) on public.profiles to authenticated;                 -- not is_admin!
grant update (name, emoji, simplify_debts) on public.groups to authenticated;
grant delete on public.groups to authenticated;
grant insert (expense_id, user_id, body), delete on public.comments to authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'add_friend_by_email(text)','remove_friend(uuid)','create_group(text,text)','add_group_member(uuid,text)',
    'join_group(text)','remove_group_member(uuid,uuid)','regenerate_join_code(uuid)','save_expense(jsonb)',
    'delete_expense(uuid)','restore_expense(uuid)','is_admin()','is_group_member(uuid)','is_friend(uuid)',
    'can_see_expense(uuid)','can_see_profile(uuid)','group_balance(uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. RECEIPT PHOTOS (Supabase Storage, private bucket)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('receipts', 'receipts', false, 5242880, array['image/jpeg','image/png','image/webp'])
    on conflict (id) do nothing;

    drop policy if exists receipts_upload on storage.objects;
    create policy receipts_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

    drop policy if exists receipts_read on storage.objects;
    create policy receipts_read on storage.objects for select to authenticated
      using (bucket_id = 'receipts' and (
        (storage.foldername(name))[1] = auth.uid()::text
        or public.is_admin()
        or exists (select 1 from public.expenses e where e.receipt_path = name and public.can_see_expense(e.id))));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 8. REALTIME (change on one phone → shows on every other device)
-- ---------------------------------------------------------------------
alter table public.expenses       replica identity full;
alter table public.expense_shares replica identity full;
alter table public.group_members  replica identity full;
alter table public.friendships    replica identity full;
alter table public.comments       replica identity full;

do $$
declare t text;
begin
  foreach t in array array['expenses','expense_shares','comments','groups','group_members','friendships','profiles'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- =====================================================================
-- 9. MAKE YOURSELF ADMIN  (run separately, AFTER you sign up in the app)
--   update public.profiles set is_admin = true where email = 'you@example.com';
-- =====================================================================

-- ===== included from update-2-privacy-admin.sql =====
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

-- ===== included from update-3-home-visitors.sql =====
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
