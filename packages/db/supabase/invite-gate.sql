-- OPTIONAL. Applied by hand (SQL editor / MCP), never by `pnpm db:migrate`, and only if you
-- decide that new accounts must be invited. Nothing in the app needs this file.
--
-- Requires migration 0005 (public.early_access_signups) and auth-hooks.sql to be applied first.
-- Safe to re-run. It contains no transaction statements, so it can run in the SQL editor as one
-- script, and the test applies it inside a transaction it rolls back.
--
-- Two independent pieces:
--
--   1. mark_early_access_joined() + trigger: when a row lands in auth.users, the waiting-list row
--      with the same email (if any) becomes `joined` and leaves the line. This is ACTIVE as soon
--      as the file is applied, in every mode. It only changes `early_access_signups.status`.
--
--   2. early_access_before_user_created(event): a Supabase "Before User Created" auth hook that
--      refuses to create an account for an email that has not been invited. INERT until you switch
--      it on in the dashboard (the manual step at the bottom). Until then every sign-up behaves
--      exactly as it does today.
--
-- Until piece 2 is switched on, Atlas is NOT invite-only and nothing in the product may say it is.
-- The web flag NEXT_PUBLIC_EARLY_ACCESS_MODE=waitlist only changes where the landing buttons point.
--
-- Before you switch piece 2 on:
--   * People who must be able to register have to be on the list with status 'invited' (or
--     'joined'): you, other staff, and any university pilot students. Ask them to join at
--     /early-access first, then invite them. Do not insert rows on someone's behalf unless you
--     hold their consent, because consented_at records that they gave it.
--   * Existing accounts are unaffected: the hook only runs when a new account is created.
--   * It applies to every way of creating an account (email and password, Google, Microsoft,
--     GitHub), because they all create a row in auth.users.

-- 1. Mark waiting-list people as joined when their account is created ---------------------

create or replace function public.mark_early_access_joined()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- early_access_signups.email is stored trimmed and lower-cased (a CHECK enforces it), so the
  -- account's email is normalized the same way and compared for equality, never with LIKE.
  update public.early_access_signups
     set status = 'joined'
   where email = lower(btrim(new.email))
     and status <> 'joined';
  return new;
end;
$$;

revoke execute on function public.mark_early_access_joined() from authenticated, anon, public;

drop trigger if exists on_auth_user_created_early_access on auth.users;
create trigger on_auth_user_created_early_access
  after insert on auth.users
  for each row execute function public.mark_early_access_joined();

-- 2. Before User Created hook: only invited people can create an account -------------------

create or replace function public.early_access_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  -- `#>>` yields NULL, never an error, for a missing key or an event of the wrong shape (an
  -- array, a string, JSON null), so a malformed event is simply refused below.
  v_email := lower(btrim(coalesce(event #>> '{user,email}', '')));

  -- 'invited' is the normal way in. 'joined' is let through too, so a person who deleted their
  -- account (their list row stays) can create a new one; they were invited once already.
  -- Equality on the unique email index: no pattern matching, nothing from the event reaches SQL
  -- text, and an address cannot match another by containing % or _.
  if v_email <> '' and exists (
    select 1
      from public.early_access_signups s
     where s.email = v_email
       and s.status in ('invited', 'joined')
  ) then
    return '{}'::jsonb;
  end if;

  -- The same answer whether the address is unknown or only waiting, so the sign-up form cannot
  -- be used to find out who is on the list. The text is shown to the person as-is.
  return jsonb_build_object(
    'error', jsonb_build_object(
      'message', 'Atlas is in early access, and new accounts need an invitation. Join the early-access list on our website and we will email you when a spot opens.',
      'http_code', 403
    )
  );
end;
$$;

-- supabase_auth_admin is the role Supabase Auth runs hooks as. The function is SECURITY DEFINER,
-- so that role needs no access to the table itself, and nobody else may call it (functions in
-- `public` are otherwise reachable through the Data API as RPC).
grant usage on schema public to supabase_auth_admin;
grant execute on function public.early_access_before_user_created(jsonb) to supabase_auth_admin;
revoke execute on function public.early_access_before_user_created(jsonb) from authenticated, anon, public;

-- Manual step (this is what turns the gate on, and turning it off again is the same switch):
--   Dashboard -> Authentication -> Hooks -> Before User Created -> Postgres function ->
--   public.early_access_before_user_created.
-- Check it with a throwaway address that is not on the list: sign-up must answer 403 with the
-- message above, and an address you have set to status 'invited' must sign up normally.
