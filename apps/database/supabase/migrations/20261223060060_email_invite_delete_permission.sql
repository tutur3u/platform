-- Deleting a pending email invitation needs manage_workspace_members, like
-- sending or changing one. People can still remove an invitation sent to their
-- own address.
-- Rollback: apps/database/rollbacks/20261223060060_email_invite_delete_permission.rollback.sql

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy "Enable delete for organization members and current user"
on public.workspace_email_invites;

create policy workspace_email_invites_delete_permitted
on public.workspace_email_invites for delete to authenticated
using (
  lower((select auth.email())) = lower(email)
  or (
    public.is_org_member((select auth.uid()), ws_id)
    and public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_workspace_members')
  )
);

-- Stop, and undo everything above, unless the table has exactly these policies.
-- The grants stay as they are.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  with expected (relation, policy, mode, command, roles) as (values
    ('workspace_email_invites', 'workspace_email_invites_delete_permitted', 'PERMISSIVE', 'DELETE', '{authenticated}'),
    ('workspace_email_invites', 'Allow member managers to send email invites', 'PERMISSIVE', 'INSERT', '{authenticated}'),
    ('workspace_email_invites', 'Allow member managers to update email invites', 'PERMISSIVE', 'UPDATE', '{authenticated}'),
    ('workspace_email_invites', 'Enable read access for organization members and current user', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('workspace_email_invites', 'personal_workspace_owner_only', 'RESTRICTIVE', 'SELECT', '{authenticated}'),
    ('workspace_email_invites', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}')
  ), actual as (
    select tablename::text, policyname::text, permissive, cmd, roles::text
    from pg_catalog.pg_policies
    where schemaname = 'public' and tablename in (select relation from expected)
  ), differences as (
    select 'missing' as state, missing.*
    from (table expected except table actual) as missing
    union all
    select 'unexpected', unexpected.*
    from (table actual except table expected) as unexpected
  )
  select string_agg(format('%s %s on %s (%s %s to %s)',
    state, policy, relation, mode, command, roles), '; ') into problem
  from differences;
  if problem is not null then
    raise exception 'policies differ: %', problem;
  end if;

  select string_agg(c.relname, ', ') into problem
  from pg_catalog.pg_class as c
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('workspace_email_invites')
    and not c.relrowsecurity;
  if problem is not null then
    raise exception 'row security is off: %', problem;
  end if;
end
$$;

commit;
