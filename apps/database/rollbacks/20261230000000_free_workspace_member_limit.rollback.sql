-- Removes the member limit of the Free plan. No membership changes. The list of
-- exceptions goes with it, so save it first if the limit is to come back. To
-- only stop the limit, set private.free_member_limit.enabled to false instead.
begin;
set local lock_timeout = '5s';
drop trigger if exists trg_enforce_free_member_limit on public.workspace_members;
drop function if exists private.enforce_free_member_limit();
drop function if exists private.get_free_member_places(uuid);
drop function if exists private.free_member_places_used(uuid);
drop function if exists private.free_member_limit_of(uuid);
drop function if exists private.needs_free_member_place(
  uuid, uuid, public.workspace_member_type
);
drop table if exists private.free_member_limit_exceptions;
drop table if exists private.free_member_limit;
commit;
