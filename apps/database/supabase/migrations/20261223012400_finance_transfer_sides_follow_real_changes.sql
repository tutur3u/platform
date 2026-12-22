-- The two sides of a transfer share an amount and a report setting. An edit that
-- touches neither, such as another creator or category, must leave the amounts of
-- both sides alone, also when they differ, as in a transfer with a fee.
--
-- Three trigger functions change these amounts. After this file:
-- 1. sync_transfer_transactions copies a value only when that value changed. It
--    copies an amount only between wallets with one currency, and only when both
--    transactions belong to this transfer alone. The report setting still
--    reaches the other side of every transfer.
-- 2. update_transaction_amount sets the sign only when the amount changed: the
--    sending side is negative and the receiving side positive. A transaction
--    that is both, in two transfers, keeps the amount it is given.
-- 3. update_wallet_transactions turns the amounts of a category when it switches
--    between income and expense. It skips transfers, whose sign is their
--    direction.
--
-- Locks: replacing a function locks no table, and the triggers stay as they are.
-- Existing rows are neither checked nor changed.
--
-- Rollback: run the earlier definitions again. For 1 that is the one in
-- 20260209100000 with private.workspace_wallets instead of
-- public.workspace_wallets and "set search_path = private, public, pg_temp",
-- as 20260601002502 left it. For 2 and 3 it is the one in 20240501095759.
-- Replacing a function keeps its rights, so the revokes below stay in force.
-- Postgres checks them when a trigger is created, not when it fires.
-- tuturuuu: no-grant (trigger)

create or replace function public.sync_transfer_transactions()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.report_opt_in is distinct from old.report_opt_in then
    update public.wallet_transactions other
    set report_opt_in = new.report_opt_in
    from public.workspace_wallet_transfers link
    where (link.from_transaction_id = new.id or link.to_transaction_id = new.id)
      and other.id = case
        when link.from_transaction_id = new.id then link.to_transaction_id
        else link.from_transaction_id
      end
      and other.report_opt_in <> new.report_opt_in;
  end if;

  if new.amount is distinct from old.amount then
    update public.wallet_transactions other
    set amount = case
      when link.from_transaction_id = new.id then abs(new.amount)
      else -abs(new.amount)
    end
    from public.workspace_wallet_transfers link,
      private.workspace_wallets own_wallet,
      private.workspace_wallets other_wallet
    where (link.from_transaction_id = new.id or link.to_transaction_id = new.id)
      and other.id = case
        when link.from_transaction_id = new.id then link.to_transaction_id
        else link.from_transaction_id
      end
      and other.amount <> case
        when link.from_transaction_id = new.id then abs(new.amount)
        else -abs(new.amount)
      end
      and own_wallet.id = new.wallet_id
      and other_wallet.id = other.wallet_id
      and own_wallet.currency = other_wallet.currency
      and not exists (
        select 1
        from public.workspace_wallet_transfers second
        where (
            second.from_transaction_id in (new.id, other.id)
            or second.to_transaction_id in (new.id, other.id)
          )
          and (second.from_transaction_id, second.to_transaction_id)
            is distinct from (link.from_transaction_id, link.to_transaction_id)
      );
  end if;

  return new;
end;
$$;
revoke all on function public.sync_transfer_transactions()
  from public, anon, authenticated;

create or replace function public.update_transaction_amount()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  sends boolean;
  receives boolean;
begin
  if new.amount is not distinct from old.amount then
    return new;
  end if;

  sends := exists (
    select 1
    from public.workspace_wallet_transfers
    where from_transaction_id = new.id
  );
  receives := exists (
    select 1
    from public.workspace_wallet_transfers
    where to_transaction_id = new.id
  );

  if sends and not receives then
    new.amount := -abs(new.amount);
  elsif receives and not sends then
    new.amount := abs(new.amount);
  end if;

  return new;
end;
$$;
revoke all on function public.update_transaction_amount()
  from public, anon, authenticated;

create or replace function public.update_wallet_transactions()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if old.is_expense <> new.is_expense then
    update public.wallet_transactions own
    set amount = -own.amount
    where own.category_id = new.id
      and case when new.is_expense then own.amount > 0 else own.amount < 0 end
      and not exists (
        select 1
        from public.workspace_wallet_transfers link
        where link.from_transaction_id = own.id
          or link.to_transaction_id = own.id
      );
  end if;

  return new;
end;
$$;
revoke all on function public.update_wallet_transactions()
  from public, anon, authenticated;
