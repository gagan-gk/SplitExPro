-- =====================================================================
-- SplitExPro – UPDATE 1: "Delete my account"
-- You already ran schema.sql? Then run ONLY this file once in
-- Supabase → SQL Editor → New query → Run.  (Safe to re-run.)
-- =====================================================================

-- Keep a "Deleted user" name on old expenses after the login is removed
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
