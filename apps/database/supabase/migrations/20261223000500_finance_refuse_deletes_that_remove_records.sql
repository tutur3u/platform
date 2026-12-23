-- Foreign keys that cascade let one delete remove records in other places:
--   a wallet      takes the other side of its transfers in other wallets, and
--                 its invoices with their payments
--   a category    takes every transaction, invoice and budget that uses it
--   a contact     takes their invoices, and with them the payments
--   a payment     takes the invoice it belongs to
-- These four deletes are refused with SQLSTATE 23503 and a fixed message.
--
-- The check runs before the row goes and never blocks a whole workspace: a
-- cascade reaches these tables after the workspace row is gone, and each check
-- stops there, in whatever order the foreign keys fire. A foreign key with
-- NO ACTION cannot do this, because its check for a category may run before the
-- workspace has removed the wallets.
-- An invoice is deleted before its payment, and a merge moves the invoices
-- before it deletes the contact, so both keep working.
--
-- A delete locks its row first. Anything that would add a use of that row takes
-- a key share lock on it, so it either commits before the check, which then sees
-- it, or fails afterwards.
--
-- The functions run as their owner so that they count every row, whatever the
-- caller can read.
--
-- Categories and invoices are deleted through the Finance and Inventory APIs,
-- which use the service role. Signed-in clients do not need DELETE on these two
-- tables. Transactions and wallets are already set up that way.
--
-- Locks: creating a trigger blocks writes, not reads, on the table until this
-- file commits. No row is read, so it takes milliseconds once it has the lock.
-- Transactions come before wallets, the order in which storing a payment locks
-- them, so the two cannot block each other. A table that stays busy for two
-- seconds ends the migration with nothing changed; it can then be run again.
-- Existing rows are neither checked nor changed.
--
-- Rollback:
--   drop trigger guard_wallet_delete_tr on private.workspace_wallets;
--   drop trigger guard_transaction_category_delete_tr on public.transaction_categories;
--   drop trigger guard_contact_delete_tr on public.workspace_users;
--   drop trigger guard_payment_delete_tr on public.wallet_transactions;
--   drop function private.guard_wallet_delete();
--   drop function private.guard_transaction_category_delete();
--   drop function private.guard_contact_delete();
--   drop function private.guard_payment_delete();
--   grant delete on public.transaction_categories, public.finance_invoices
--     to anon, authenticated;
set local lock_timeout = '2s';

-- tuturuuu: no-grant (trigger)
create or replace function private.guard_wallet_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if not exists (select 1 from public.workspaces where id = old.ws_id) then
    return old;
  end if;

  -- A transfer being stored holds these rows, so wait for it.
  perform 1
  from public.wallet_transactions
  where wallet_id = old.id
  order by id
  for update;

  if exists (
    select 1
    from public.wallet_transactions own
    join public.workspace_wallet_transfers link
      on link.from_transaction_id = own.id or link.to_transaction_id = own.id
    join public.wallet_transactions other
      on other.id in (link.from_transaction_id, link.to_transaction_id)
    where own.wallet_id = old.id
      and other.wallet_id <> old.id
  ) then
    raise exception using errcode = '23503', message = 'WALLET_HAS_TRANSFERS';
  end if;

  if exists (
    select 1 from public.finance_invoices where wallet_id = old.id
  ) or exists (
    select 1
    from public.wallet_transactions payment
    where payment.wallet_id = old.id
      and (
        payment.invoice_id is not null
        or exists (
          select 1
          from public.finance_invoices invoice
          where invoice.transaction_id = payment.id
        )
      )
  ) then
    raise exception using errcode = '23503', message = 'WALLET_HAS_INVOICES';
  end if;

  return old;
end;
$$;

create or replace function private.guard_transaction_category_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from public.workspaces where id = old.ws_id)
    and (
      exists (select 1 from public.wallet_transactions where category_id = old.id)
      or exists (select 1 from public.finance_invoices where category_id = old.id)
      or exists (select 1 from public.finance_budgets where category_id = old.id)
    )
  then
    raise exception using
      errcode = '23503', message = 'TRANSACTION_CATEGORY_IN_USE';
  end if;

  return old;
end;
$$;

create or replace function private.guard_contact_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from public.workspaces where id = old.ws_id)
    and exists (select 1 from public.finance_invoices where customer_id = old.id)
  then
    raise exception using errcode = '23503', message = 'CONTACT_HAS_INVOICES';
  end if;

  return old;
end;
$$;

create or replace function private.guard_payment_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  owning_invoice_id uuid;
begin
  select id into owning_invoice_id
  from public.finance_invoices
  where transaction_id = old.id;

  if owning_invoice_id is not null
    and exists (
      select 1
      from private.workspace_wallets wallet
      join public.workspaces workspace on workspace.id = wallet.ws_id
      where wallet.id = old.wallet_id
    )
  then
    raise exception using
      errcode = '23503',
      message = 'PAYMENT_HAS_INVOICE',
      detail = owning_invoice_id::text;
  end if;

  return old;
end;
$$;

revoke all on function private.guard_wallet_delete()
  from public, anon, authenticated;
revoke all on function private.guard_transaction_category_delete()
  from public, anon, authenticated;
revoke all on function private.guard_contact_delete()
  from public, anon, authenticated;
revoke all on function private.guard_payment_delete()
  from public, anon, authenticated;

revoke delete on public.transaction_categories, public.finance_invoices
  from public, anon, authenticated;

create or replace trigger guard_payment_delete_tr
  before delete on public.wallet_transactions
  for each row execute function private.guard_payment_delete();
create or replace trigger guard_wallet_delete_tr
  before delete on private.workspace_wallets
  for each row execute function private.guard_wallet_delete();
create or replace trigger guard_transaction_category_delete_tr
  before delete on public.transaction_categories
  for each row execute function private.guard_transaction_category_delete();
create or replace trigger guard_contact_delete_tr
  before delete on public.workspace_users
  for each row execute function private.guard_contact_delete();
