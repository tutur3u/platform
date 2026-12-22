-- The app decides whether a person may delete transactions and then deletes
-- them. In between, another request can link a row to a transfer, move it to
-- another wallet or make it confidential. This function repeats those checks
-- while it holds the rows, and deletes all of them or none.
-- p_wallet_ids are the wallets the person has delete access to.
-- p_allow_confidential is true when they may delete confidential rows.
-- Rollback: drop the function. The app then deletes the rows directly.
create or replace function private.delete_wallet_transactions_checked(
  p_ws_id uuid,
  p_transaction_ids uuid[],
  p_wallet_ids uuid[],
  p_allow_confidential boolean
)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  requested integer;
  allowed integer;
begin
  -- Storing a transfer link needs a lock on both rows, so none can be added
  -- from here on, and the checks below see every link stored before.
  perform 1
  from public.wallet_transactions
  where id = any(p_transaction_ids)
  order by id
  for update;

  select count(distinct id) into requested from unnest(p_transaction_ids) id;
  select count(*) into allowed
  from public.wallet_transactions t
  join private.workspace_wallets w on w.id = t.wallet_id
  where t.id = any(p_transaction_ids)
    and w.ws_id = p_ws_id
    and w.id = any(p_wallet_ids)
    and (
      p_allow_confidential
      or not (
        coalesce(t.is_amount_confidential, false)
        or coalesce(t.is_description_confidential, false)
        or coalesce(t.is_category_confidential, false)
      )
    );

  -- The other side of a transfer goes too, so it has to be on the list.
  if allowed is distinct from requested or exists (
    select 1
    from public.workspace_wallet_transfers link
    where (
        link.from_transaction_id = any(p_transaction_ids)
        or link.to_transaction_id = any(p_transaction_ids)
      )
      and not (
        link.from_transaction_id = any(p_transaction_ids)
        and link.to_transaction_id = any(p_transaction_ids)
      )
  ) then
    raise exception using errcode = 'P0001', message = 'TRANSACTIONS_CHANGED';
  end if;

  delete from public.wallet_transactions where id = any(p_transaction_ids);
  return requested;
end;
$$;

revoke all on function private.delete_wallet_transactions_checked(uuid, uuid[], uuid[], boolean)
  from public, anon, authenticated;
grant execute on function private.delete_wallet_transactions_checked(uuid, uuid[], uuid[], boolean)
  to service_role;
