-- Direct reads of invoices and their lines need view_invoices, as in the API,
-- and only the server writes them.
--
-- Deploy the application first. Its server code reads and writes invoices with
-- the service role after its own permission checks and works before and after
-- this migration. No mobile or browser client uses these tables directly.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy "Enable all access for organization members"
on public.finance_invoices;

create policy finance_invoices_select_permitted
on public.finance_invoices for select to authenticated
using (
  public.is_org_member((select auth.uid()), ws_id)
  and public.has_workspace_permission(ws_id, (select auth.uid()), 'view_invoices')
);

-- The groups follow the invoice: the subquery runs under the policy above.
drop policy "Enable all access for organization members"
on public.finance_invoice_user_groups;

create policy finance_invoice_user_groups_select_permitted
on public.finance_invoice_user_groups for select to authenticated
using (
  exists (
    select 1 from public.finance_invoices as fi
    where fi.id = finance_invoice_user_groups.invoice_id
  )
);

-- finance_invoice_products keeps its policy, which reads tables that only the
-- server may read, and finance_invoice_promotions is open to the server only.
-- Direct reads of both stay refused. The application reads them on the server.
revoke insert, update, delete, truncate on table
  public.finance_invoices,
  public.finance_invoice_user_groups,
  public.finance_invoice_products,
  public.finance_invoice_promotions
from anon, authenticated;

-- Stop, and undo everything above, unless the tables have exactly these policies
-- and client roles have no write access.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  with expected (relation, policy, mode, command, roles) as (values
    ('finance_invoices', 'finance_invoices_select_permitted', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('finance_invoices', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('finance_invoice_user_groups', 'finance_invoice_user_groups_select_permitted', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('finance_invoice_user_groups', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('finance_invoice_products', 'Enable all access for workspace members', 'PERMISSIVE', 'ALL', '{authenticated}'),
    ('finance_invoice_products', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('finance_invoice_promotions', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}')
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
    and c.relname in ('finance_invoices', 'finance_invoice_user_groups', 'finance_invoice_products', 'finance_invoice_promotions')
    and not c.relrowsecurity;
  if problem is not null then
    raise exception 'row security is off: %', problem;
  end if;

  select string_agg(format('%s %s %s', role_name, privilege, relation), '; ') into problem
  from unnest(array['anon', 'authenticated']) as role_name,
    unnest(array['public.finance_invoices',
      'public.finance_invoice_user_groups',
      'public.finance_invoice_products',
      'public.finance_invoice_promotions']) as relation,
    unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
  where has_table_privilege(role_name, relation, privilege)
    or case when privilege in ('INSERT', 'UPDATE')
      then has_any_column_privilege(role_name, relation, privilege) else false end;
  if problem is not null then
    raise exception 'unexpected access: %', problem;
  end if;
end
$$;

commit;
