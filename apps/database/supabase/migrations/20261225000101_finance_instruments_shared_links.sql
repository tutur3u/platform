-- Finance instruments, 1 of 5: one bank transaction can pay for several lots or
-- coupons, a lot can belong to a purchase, and a link can be added, replaced or
-- taken off later. Entries made through today's functions keep today's rule: the
-- transaction must be for exactly their amount.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop before changing anything when a function to be replaced is not the version
-- this was written from, so a later fix is never overwritten.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $base$
declare
  v_changed text;
begin
  select string_agg(e.name, ', ' order by e.name) into v_changed
  from (values
    ('trg_finance_instrument_tx_ws_guard', '5a418867e03406b072ff8ce3d1d4b090'),
    ('trg_finance_instrument_lot_guard', 'ee57a8ecf8cd879ab492f1c0943220c1'),
    ('trg_finance_instrument_tx_coupon_amount', '0442c8c0718a78d04048e8a14f09dea9'),
    ('create_finance_instrument_lot', '41c132135ea598d41b2072f3d658c0d8')
  ) as e (name, body_md5)
  where (
    select count(*) = 1 and bool_and(md5(p.prosrc) = e.body_md5)
    from pg_proc p
    where p.pronamespace = to_regnamespace('private') and p.proname = e.name
  ) is not true;

  if v_changed is not null then
    raise exception using
      errcode = '55000',
      message = 'Finance instrument functions differ from the expected version, so nothing was changed: ' || v_changed;
  end if;
end;
$base$;

alter table private.finance_instrument_lots
  add column purchase_id uuid,
  add column line_label text
    check (length(btrim(line_label)) between 1 and 60 and line_label = btrim(line_label));

comment on column private.finance_instrument_lots.purchase_id is
  'Lots bought together share it. Null means the lot is a purchase of its own.';
comment on column private.finance_instrument_lots.line_label is
  'Line number on the bank''s confirmation. With product and bank reference it names one lot.';

create index finance_instrument_lots_purchase_idx
  on private.finance_instrument_lots (ws_id, purchase_id)
  where purchase_id is not null;

-- The same line of a confirmation cannot be entered twice. The lot opened by a
-- partial sale carries the line on, and a void lot frees it.
create unique index finance_instrument_lots_line_key
  on private.finance_instrument_lots (ws_id, product_id, coalesce(bank_reference, ''), line_label)
  where line_label is not null and parent_lot_id is null and status <> 'void';

-- What each entry explains of its transaction. Existing links all explain the
-- whole amount: a transaction could have one link, for exactly its amount. Their
-- checks were made when they were added and are not repeated here.
alter table private.finance_instrument_transactions
  add column explained_amount bigint check (explained_amount >= 0);

alter table private.finance_instrument_transactions disable trigger user;
update private.finance_instrument_transactions fit
   set explained_amount = abs(wt.amount)::bigint
  from public.wallet_transactions wt
 where wt.id = fit.transaction_id;
alter table private.finance_instrument_transactions enable trigger user;

alter table private.finance_instrument_transactions
  alter column explained_amount set not null,
  drop constraint finance_instrument_transactions_transaction_id_key;

comment on column private.finance_instrument_transactions.explained_amount is
  'The part of the transaction this entry accounts for. Set by a trigger, never by a caller.';

-- A posting the app made belongs to one entry. An existing one can be shared.
create unique index finance_instrument_transactions_created_key
  on private.finance_instrument_transactions (transaction_id)
  where ownership = 'created';
create index finance_instrument_transactions_transaction_idx
  on private.finance_instrument_transactions (transaction_id);
create unique index finance_instrument_transactions_lot_role_key
  on private.finance_instrument_transactions (lot_id, role)
  where lot_id is not null;
create unique index finance_instrument_transactions_coupon_key
  on private.finance_instrument_transactions (coupon_id)
  where coupon_id is not null;

-- A part of a linked transaction that no entry explains, seen and confirmed by a
-- person. It is only valid for exactly this amount, so any change of the links
-- removes it.
create table private.finance_instrument_link_rests (
  transaction_id uuid primary key
    references public.wallet_transactions(id) on delete cascade,
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  amount bigint not null check (amount > 0),
  confirmed_by uuid references public.users(id) on delete set null,
  confirmed_at timestamptz not null default now()
);
create index finance_instrument_link_rests_ws_idx
  on private.finance_instrument_link_rests (ws_id);
alter table private.finance_instrument_link_rests enable row level security;
revoke all on table private.finance_instrument_link_rests
  from public, anon, authenticated, service_role;
grant select, insert, delete on table private.finance_instrument_link_rests to service_role;

-- Ownership, wallet, direction and confidentiality of a link, and what it
-- explains. Whether the amounts add up is checked after this, by the next trigger.
create or replace function private.trg_finance_instrument_tx_ws_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_tx record;
  v_lot_id uuid;
  v_lot private.finance_instrument_lots%rowtype;
  v_product private.finance_instrument_products%rowtype;
  v_coupon private.finance_instrument_coupons%rowtype;
  v_disposal private.finance_instrument_disposals%rowtype;
  v_lot_principal numeric;
  v_tx_any_conf boolean;
  v_tx_all_conf boolean;
begin
  select wt.id, wt.wallet_id, wt.amount,
         coalesce(wt.is_amount_confidential, false) as is_amount_confidential,
         coalesce(wt.is_description_confidential, false) as is_description_confidential,
         coalesce(wt.is_category_confidential, false) as is_category_confidential,
         w.ws_id as wallet_ws_id
    into v_tx
  from public.wallet_transactions wt
  join private.workspace_wallets w on w.id = wt.wallet_id
  where wt.id = new.transaction_id
  for update of wt;

  if not found or v_tx.wallet_ws_id <> new.ws_id then
    raise exception using
      errcode = 'P0002',
      message = 'Resource not found';
  end if;

  v_lot_id := new.lot_id;
  if v_lot_id is null and new.coupon_id is not null then
    select * into v_coupon
    from private.finance_instrument_coupons
    where ws_id = new.ws_id and id = new.coupon_id;
    v_lot_id := v_coupon.lot_id;
  elsif v_lot_id is null and new.disposal_id is not null then
    select * into v_disposal
    from private.finance_instrument_disposals
    where ws_id = new.ws_id and id = new.disposal_id;
    v_lot_id := v_disposal.lot_id;
  end if;

  select * into v_lot
  from private.finance_instrument_lots
  where ws_id = new.ws_id and id = v_lot_id;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'Resource not found';
  end if;

  select * into v_product
  from private.finance_instrument_products
  where ws_id = new.ws_id and id = v_lot.product_id;

  v_tx_any_conf := v_tx.is_amount_confidential or v_tx.is_description_confidential or v_tx.is_category_confidential;
  v_tx_all_conf := v_tx.is_amount_confidential and v_tx.is_description_confidential and v_tx.is_category_confidential;

  if private.finance_instrument_lot_chain_confidential(new.ws_id, v_lot.id) then
    if not v_tx_all_conf then
      raise exception using
        errcode = '22023',
        message = 'Confidential lot requires fully confidential linked transaction';
    end if;
  elsif v_tx_any_conf then
    raise exception using
      errcode = '22023',
      message = 'Non-confidential lot cannot link a confidential transaction';
  end if;

  v_lot_principal := v_lot.quantity::numeric
    * coalesce(v_lot.price_per_certificate, v_lot.face_value)::numeric;
  if new.role = 'purchase_in' then
    if v_tx.wallet_id <> v_product.holding_wallet_id or v_tx.amount <= 0 then
      raise exception using errcode = '22023', message = 'Invalid purchase_in transaction leg';
    end if;
  elsif new.role = 'purchase_out' then
    if v_tx.wallet_id = v_product.holding_wallet_id or v_tx.amount >= 0 then
      raise exception using errcode = '22023', message = 'Invalid purchase_out transaction leg';
    end if;
  elsif new.role = 'coupon' then
    if new.coupon_id is null or v_tx.amount < 0
       or (v_coupon.receiving_wallet_id is not null and v_tx.wallet_id <> v_coupon.receiving_wallet_id) then
      raise exception using errcode = '22023', message = 'Invalid coupon transaction leg';
    end if;
  elsif new.role = 'sale_principal_out' then
    if new.disposal_id is null or v_tx.wallet_id <> v_product.holding_wallet_id
       or v_tx.amount >= 0 or v_tx.amount::numeric <> -v_disposal.principal_returned::numeric then
      raise exception using errcode = '22023', message = 'Invalid sale_principal_out transaction leg';
    end if;
  elsif new.role = 'sale_principal_in' then
    if new.disposal_id is null or v_tx.wallet_id = v_product.holding_wallet_id
       or v_tx.wallet_id <> v_disposal.receiving_wallet_id
       or v_tx.amount <= 0 or v_tx.amount::numeric <> v_disposal.principal_returned::numeric then
      raise exception using errcode = '22023', message = 'Invalid sale_principal_in transaction leg';
    end if;
  elsif new.role = 'sale_return' then
    if new.disposal_id is null or v_tx.wallet_id = v_product.holding_wallet_id
       or v_tx.wallet_id <> v_disposal.receiving_wallet_id or v_tx.amount = 0 then
      raise exception using errcode = '22023', message = 'Invalid sale_return transaction leg';
    end if;
  end if;

  new.explained_amount := case
    when new.role in ('purchase_in', 'purchase_out') then v_lot_principal
    when new.role = 'coupon' then v_coupon.amount
    else abs(v_tx.amount)
  end;

  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_tx_ws_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_tx_ws_guard()
  to service_role;

-- The ownership check holds a lock on the transaction, so of two entries linking
-- it at once the second one sees the first.
create or replace function private.trg_finance_instrument_tx_coupon_amount()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_settles boolean := coalesce(current_setting('tuturuuu.instrument_settles_rest', true), '') = '1';
  v_amount numeric;
  v_rest numeric;
  v_others record;
begin
  select abs(wt.amount)::numeric into v_amount
  from public.wallet_transactions wt
  where wt.id = new.transaction_id;

  select coalesce(sum(fit.explained_amount), 0)::numeric as explained,
         count(*) filter (
           where fit.ownership <> 'linked' or fit.role <> new.role
         ) as other_kind,
         count(*) as links
    into v_others
  from private.finance_instrument_transactions fit
  where fit.transaction_id = new.transaction_id
    and fit.id <> new.id;

  if v_others.other_kind > 0 or (v_others.links > 0 and new.ownership <> 'linked') then
    raise exception using
      errcode = '23505',
      message = 'Linked transaction already belongs to another kind of entry';
  end if;

  v_rest := v_amount - v_others.explained - new.explained_amount;
  -- Only functions that settle the rest themselves may leave one for now.
  if v_rest = 0 or (v_rest > 0 and v_settles) then
    return new;
  end if;

  raise exception using
    errcode = '22023',
    message = case
      when (v_others.links > 0 or v_settles) and v_rest < 0
        then 'Linked transaction is smaller than the entries it would pay for'
      when v_others.links > 0
        then 'Linked transaction has a rest that no entry explains'
      when new.role = 'coupon' then 'Linked transaction amount must match the coupon amount'
      else format('Invalid %s transaction leg', new.role)
    end;
end;
$$;

revoke all on function private.trg_finance_instrument_tx_coupon_amount()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_tx_coupon_amount()
  to service_role;

drop trigger finance_instrument_tx_zz_linked_amount_tr
  on private.finance_instrument_transactions;
create trigger finance_instrument_tx_zz_linked_amount_tr
  before insert or update on private.finance_instrument_transactions
  for each row
  when (new.role in ('purchase_out', 'purchase_in', 'coupon'))
  execute function private.trg_finance_instrument_tx_coupon_amount();

create function private.trg_finance_instrument_tx_rest_reset()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  delete from private.finance_instrument_link_rests
  where transaction_id = coalesce(new.transaction_id, old.transaction_id);
  return null;
end;
$$;

revoke all on function private.trg_finance_instrument_tx_rest_reset()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_tx_rest_reset()
  to service_role;

create trigger finance_instrument_tx_rest_reset_tr
  after insert or delete on private.finance_instrument_transactions
  for each row execute function private.trg_finance_instrument_tx_rest_reset();

-- Purchase and line are fixed once they are set.
create or replace function private.trg_finance_instrument_lot_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.workspaces where id = old.ws_id) then
      return old;
    end if;
    if exists (
      select 1 from private.finance_instrument_disposals
      where ws_id = old.ws_id and (lot_id = old.id or child_lot_id = old.id)
    ) or exists (
      select 1 from private.finance_instrument_transactions
      where ws_id = old.ws_id and lot_id = old.id
    ) or exists (
      select 1 from private.finance_instrument_lots
      where ws_id = old.ws_id and parent_lot_id = old.id
    ) then
      raise exception using
        errcode = '23503',
        message = format('Instrument lot %s has linked disposals, child lots, or transactions and cannot be deleted', old.id);
    end if;
    return old;
  end if;

  if new.ws_id <> old.ws_id
     or new.product_id <> old.product_id
     or new.rate_table_id <> old.rate_table_id
     or new.tier_index <> old.tier_index
     or new.face_value <> old.face_value
     or new.price_per_certificate is distinct from old.price_per_certificate
     or new.tier_is_manual <> old.tier_is_manual
     or new.purchase_date <> old.purchase_date
     or new.quantity <> old.quantity
     or new.parent_lot_id is distinct from old.parent_lot_id then
    raise exception using
      errcode = '55000',
      message = 'Pinned lot fields (rate table, tier, quantity, face value, price paid, purchase date) are write-once';
  end if;

  if (old.purchase_id is not null and new.purchase_id is distinct from old.purchase_id)
     or (old.line_label is not null and new.line_label is distinct from old.line_label) then
    raise exception using
      errcode = '55000',
      message = 'Purchase and line of a lot are write-once';
  end if;

  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_lot_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_lot_guard()
  to service_role;

-- Hiding a lot hides its transactions. One that also pays for a lot everybody
-- may see cannot be both, so the link has to go first.
create function private.trg_finance_instrument_lot_hide_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    with recursive own as (
      select new.id as id
      union
      select l.parent_lot_id from private.finance_instrument_lots l
      join own o on o.id = l.id
      where l.ws_id = new.ws_id and l.parent_lot_id is not null
    ),
    family as (
      select id from own
      union
      select l.id from private.finance_instrument_lots l
      join family f on f.id = l.parent_lot_id
      where l.ws_id = new.ws_id
    ),
    links as (
      select fit.transaction_id, coalesce(fit.lot_id, c.lot_id) as lot_id
      from private.finance_instrument_transactions fit
      left join private.finance_instrument_coupons c
        on c.ws_id = fit.ws_id and c.id = fit.coupon_id
      where fit.ws_id = new.ws_id and fit.ownership = 'linked'
    )
    select 1
    from links mine
    join links other
      on other.transaction_id = mine.transaction_id
     and other.lot_id not in (select id from family)
    where mine.lot_id = new.id
      and not private.finance_instrument_lot_chain_confidential(new.ws_id, other.lot_id)
  ) then
    raise exception using
      errcode = '55000',
      message = 'Cannot mark lot confidential while it shares a transaction with a lot that is not; take the link off first';
  end if;
  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_lot_hide_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_lot_hide_guard()
  to service_role;

create trigger finance_instrument_lot_hide_guard_tr
  before update of is_confidential on private.finance_instrument_lots
  for each row
  when (new.is_confidential and not old.is_confidential)
  execute function private.trg_finance_instrument_lot_hide_guard();

-- Called once by a function that linked something, after its last link. The rest
-- of the transaction must be nothing, or exactly what a person confirmed.
create function private.finance_instrument_settle_link(
  p_ws_id uuid,
  p_actor_id uuid,
  p_transaction_id uuid,
  p_confirmed_rest bigint
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_amount numeric;
  v_rest numeric;
begin
  select abs(wt.amount)::numeric into v_amount
  from public.wallet_transactions wt
  join private.workspace_wallets w on w.id = wt.wallet_id and w.ws_id = p_ws_id
  where wt.id = p_transaction_id
  for update of wt;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  select v_amount - coalesce(sum(fit.explained_amount), 0) into v_rest
  from private.finance_instrument_transactions fit
  where fit.ws_id = p_ws_id and fit.transaction_id = p_transaction_id;

  if coalesce(p_confirmed_rest, 0)::numeric <> v_rest then
    raise exception using
      errcode = '22000',
      message = format('Linked transaction has a rest of %s that no entry explains', v_rest);
  end if;

  delete from private.finance_instrument_link_rests
  where transaction_id = p_transaction_id;
  if v_rest > 0 then
    insert into private.finance_instrument_link_rests (transaction_id, ws_id, amount, confirmed_by)
    values (p_transaction_id, p_ws_id, v_rest::bigint, p_actor_id);
  end if;

  return jsonb_build_object('transaction_id', p_transaction_id, 'amount', v_amount, 'rest', v_rest);
end;
$$;

revoke all on function private.finance_instrument_settle_link(uuid, uuid, uuid, bigint)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_settle_link(uuid, uuid, uuid, bigint)
  to service_role;

-- Links entries to one existing transaction, replaces their link, or takes it off
-- (no transaction). All of them or none, so a payment for several lots is
-- explained in one step. The caller names the link it wants gone. A posting the
-- app made with an entry stays with it: void the entry to change that.
create function private.link_finance_instrument_transaction(
  p_ws_id uuid,
  p_actor_id uuid,
  p_role text,
  p_entry_ids uuid[],
  p_transaction_id uuid,
  p_replaces_transaction_id uuid default null,
  p_confirmed_rest bigint default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_entry record;
  v_coupon private.finance_instrument_coupons%rowtype;
  v_lot private.finance_instrument_lots%rowtype;
  v_link private.finance_instrument_transactions%rowtype;
  v_chain_conf boolean;
  v_wallet_id uuid;
  v_changed integer := 0;
  v_rest jsonb;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_role is null or p_role not in ('purchase_out', 'purchase_in', 'coupon') then
    raise exception using errcode = '22023', message = 'Linked transaction role must be purchase_out, purchase_in or coupon';
  end if;

  if coalesce(cardinality(p_entry_ids), 0) not between 1 and 200
     or (select count(distinct e) from unnest(p_entry_ids) e) <> cardinality(p_entry_ids) then
    raise exception using errcode = '22023', message = 'Linked transaction needs 1 to 200 different entries';
  end if;

  for v_entry in
    select e.id, coalesce(c.lot_id, e.id) as lot_id
    from unnest(p_entry_ids) as e (id)
    left join private.finance_instrument_coupons c
      on p_role = 'coupon' and c.ws_id = p_ws_id and c.id = e.id
    order by 2, 1
  loop
    perform private.finance_instrument_lock_lot_lineage(p_ws_id, v_entry.lot_id);

    v_coupon := null;
    if p_role = 'coupon' then
      select * into v_coupon
      from private.finance_instrument_coupons
      where ws_id = p_ws_id and id = v_entry.id
      for update;
      if not found then
        raise exception using errcode = 'P0002', message = 'Resource not found';
      end if;
    end if;

    -- A purchase belongs to the lot it was entered with, not to what a sale left.
    with recursive up as (
      select id, parent_lot_id from private.finance_instrument_lots
      where ws_id = p_ws_id and id = v_entry.lot_id
      union all
      select l.id, l.parent_lot_id from private.finance_instrument_lots l
      join up on up.parent_lot_id = l.id
      where l.ws_id = p_ws_id
    )
    select l.* into v_lot
    from private.finance_instrument_lots l
    where l.ws_id = p_ws_id
      and l.id = case
        when p_role = 'coupon' then v_coupon.lot_id
        else (select id from up where parent_lot_id is null)
      end;

    if not found then
      raise exception using errcode = 'P0002', message = 'Resource not found';
    end if;

    if v_lot.status = 'void' or (p_role = 'coupon' and v_coupon.status <> 'received') then
      raise exception using errcode = '55000', message = 'Linked transaction needs an entry that is in force';
    end if;

    v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
    if v_chain_conf
       and not public.has_workspace_permission(p_ws_id, p_actor_id, 'update_confidential_transactions') then
      raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
    end if;

    select * into v_link
    from private.finance_instrument_transactions
    where ws_id = p_ws_id
      and role = p_role
      and (
        (p_role = 'coupon' and coupon_id = v_coupon.id)
        or (p_role <> 'coupon' and lot_id = v_lot.id)
      );

    if v_link.id is not null and v_link.ownership = 'created' then
      raise exception using
        errcode = '55000',
        message = 'Linked transaction was made with this entry; void the entry to change it';
    end if;

    -- Already as asked, for example after a lost reply.
    continue when v_link.transaction_id is not distinct from p_transaction_id;

    if v_link.transaction_id is distinct from p_replaces_transaction_id then
      raise exception using
        errcode = 'P0409',
        message = 'Linked transaction of this entry is another one; reload and choose again';
    end if;

    if v_link.id is not null then
      delete from private.finance_instrument_transactions
      where ws_id = p_ws_id and id = v_link.id;
    end if;

    v_wallet_id := null;
    if p_transaction_id is not null then
      v_wallet_id := private.finance_instrument_validate_borrowed_tx(
        p_ws_id, p_actor_id, p_transaction_id, v_chain_conf
      );
    end if;

    if p_role = 'coupon' then
      update private.finance_instrument_coupons
         set transaction_id = p_transaction_id,
             receiving_wallet_id = v_wallet_id
       where ws_id = p_ws_id and id = v_coupon.id;
    end if;

    if p_transaction_id is not null then
      perform set_config('tuturuuu.instrument_settles_rest', '1', true);
      insert into private.finance_instrument_transactions (
        ws_id, lot_id, coupon_id, transaction_id, role, ownership
      ) values (
        p_ws_id,
        case when p_role <> 'coupon' then v_lot.id end,
        v_coupon.id,
        p_transaction_id, p_role, 'linked'
      );
      perform set_config('tuturuuu.instrument_settles_rest', '', true);
    end if;
    v_changed := v_changed + 1;
  end loop;

  -- A rest left by voiding another entry can be confirmed on links that stay as
  -- they are. A repeated request finds it confirmed and changes nothing.
  if p_transaction_id is not null and (
    v_changed > 0
    or (p_confirmed_rest is not null and not exists (
      select 1 from private.finance_instrument_link_rests
      where transaction_id = p_transaction_id and amount = p_confirmed_rest
    ))
  ) then
    -- The rest says something about the amount, so only for who may see it.
    if v_changed = 0 then
      perform private.finance_instrument_validate_borrowed_tx(
        p_ws_id, p_actor_id, p_transaction_id, v_chain_conf
      );
    end if;
    v_rest := private.finance_instrument_settle_link(
      p_ws_id, p_actor_id, p_transaction_id, p_confirmed_rest
    )->'rest';
  end if;

  return jsonb_build_object(
    'role', p_role,
    'transaction_id', p_transaction_id,
    'replaced_transaction_id', case when v_changed > 0 then p_replaces_transaction_id end,
    'changed', v_changed,
    'rest', v_rest,
    'idempotent_replay', v_changed = 0
  );
end;
$$;

revoke all on function private.link_finance_instrument_transaction(
  uuid, uuid, text, uuid[], uuid, uuid, bigint
) from public, anon, authenticated;
grant execute on function private.link_finance_instrument_transaction(
  uuid, uuid, text, uuid[], uuid, uuid, bigint
) to service_role;

commit;
