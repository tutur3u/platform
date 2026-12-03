set lock_timeout = '5s';
set statement_timeout = '30s';

-- tuturuuu: no-grant (trigger)
create or replace function public.enforce_personal_workspace_single_member()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_workspace public.workspaces%rowtype;
begin
  select * into v_workspace
  from public.workspaces
  where id = new.ws_id
  for share;

  if v_workspace.personal and new.user_id is distinct from v_workspace.creator_id then
    raise exception 'Personal workspace membership is reserved for its creator'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_personal_workspace_single_member()
  from public, anon, authenticated, service_role;

drop trigger trg_enforce_personal_workspace_single_member on public.workspace_members;
create trigger trg_enforce_personal_workspace_single_member
  before insert or update of ws_id, user_id on public.workspace_members
  for each row execute function public.enforce_personal_workspace_single_member();

reset statement_timeout;
reset lock_timeout;
