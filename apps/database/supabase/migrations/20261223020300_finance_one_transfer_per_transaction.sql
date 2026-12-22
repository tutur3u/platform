-- A transfer is one pair of transactions. Deleting or editing either side also
-- changes the other, so a transaction may belong to one transfer only. This
-- refuses a new link when either side already has another one, also when two
-- requests arrive together. Existing links are neither checked nor changed, and
-- storing one of them again is no new link, also when its transactions are
-- already in more than one transfer.
-- Rollback: drop the trigger and the function.
set local lock_timeout = '5s';

create or replace function private.guard_wallet_transfer_single_link()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Two requests that share a transaction wait here for each other, in id order,
  -- and the check below then sees the link the first one stored.
  perform 1
  from public.wallet_transactions
  where id in (new.from_transaction_id, new.to_transaction_id)
  order by id
  for no key update;

  -- An import repeats links it has stored before. The primary key keeps them
  -- single.
  if exists (
    select 1
    from public.workspace_wallet_transfers link
    where link.from_transaction_id = new.from_transaction_id
      and link.to_transaction_id = new.to_transaction_id
  ) then
    return new;
  end if;

  if exists (
    select 1
    from public.workspace_wallet_transfers link
    where (
        link.from_transaction_id in (new.from_transaction_id, new.to_transaction_id)
        or link.to_transaction_id in (new.from_transaction_id, new.to_transaction_id)
      )
      and (
        tg_op = 'INSERT'
        or (link.from_transaction_id, link.to_transaction_id)
          is distinct from (old.from_transaction_id, old.to_transaction_id)
      )
  ) then
    raise exception using
      errcode = '23505',
      message = 'A transaction can belong to one transfer only';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_wallet_transfer_single_link()
  from public, anon, authenticated;
grant execute on function private.guard_wallet_transfer_single_link()
  to service_role;

drop trigger if exists guard_wallet_transfer_single_link_tr
  on public.workspace_wallet_transfers;
create trigger guard_wallet_transfer_single_link_tr
  before insert or update of from_transaction_id, to_transaction_id
  on public.workspace_wallet_transfers
  for each row execute function private.guard_wallet_transfer_single_link();
