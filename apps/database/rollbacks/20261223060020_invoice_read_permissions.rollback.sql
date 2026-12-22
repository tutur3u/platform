-- Reverses apps/database/supabase/migrations/20261223060020_invoice_read_permissions.sql.
-- Restores the previous policies. Use it only if a reader was missed, and fix
-- that reader next.
--
-- It restores the two previous policies and grants insert, update and delete on
-- three tables to signed-in users. Nothing else is granted:
-- finance_invoice_promotions was open to the server only before as well.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy finance_invoice_user_groups_select_permitted on public.finance_invoice_user_groups;
create policy "Enable all access for organization members"
on public.finance_invoice_user_groups for all to authenticated
using (public.is_org_member((select auth.uid()), (
  select fi.ws_id from public.finance_invoices as fi
  where fi.id = finance_invoice_user_groups.invoice_id
)))
with check (public.is_org_member((select auth.uid()), (
  select fi.ws_id from public.finance_invoices as fi
  where fi.id = finance_invoice_user_groups.invoice_id
)));

drop policy finance_invoices_select_permitted on public.finance_invoices;
create policy "Enable all access for organization members"
on public.finance_invoices for all to authenticated
using (public.is_org_member((select auth.uid()), ws_id))
with check (public.is_org_member((select auth.uid()), ws_id));

grant insert, update, delete on table
  public.finance_invoices,
  public.finance_invoice_user_groups,
  public.finance_invoice_products
to authenticated;
commit;
