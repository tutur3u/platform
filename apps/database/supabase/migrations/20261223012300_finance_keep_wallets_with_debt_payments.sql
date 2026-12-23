-- Deleting a wallet also removes the links between its transactions and the debts
-- or loans they pay, which lowers what those show as paid, and its SePay events,
-- the record of the bank transfers. A wallet with either is now refused, like one
-- with transfers or invoices. A single transaction can still be deleted.
--
-- Needs 20261223000500, whose trigger runs this function. Only the last two
-- checks are new. The app gives the same answer before this file is applied.
--
-- Locks: replacing the function locks no table. Existing rows are neither
-- checked nor changed.
--
-- Rollback: run the definition of private.guard_wallet_delete() from
-- 20261223000500 again.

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

  -- Locking the transactions above also waits for a link being stored to one of
  -- them, and the delete's own lock on the wallet waits for a SePay event.
  if exists (
    select 1
    from public.wallet_transactions payment
    join private.workspace_debt_loan_transactions link
      on link.transaction_id = payment.id
    where payment.wallet_id = old.id
  ) then
    raise exception using errcode = '23503', message = 'WALLET_HAS_DEBT_PAYMENTS';
  end if;

  if exists (
    select 1 from public.sepay_webhook_events where wallet_id = old.id
  ) then
    raise exception using errcode = '23503', message = 'WALLET_HAS_SEPAY_EVENTS';
  end if;

  return old;
end;
$$;

revoke all on function private.guard_wallet_delete()
  from public, anon, authenticated;
