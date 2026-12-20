-- Report classification never moves money. NULL inherits the category and an
-- explicit false keeps a single transaction in everyday cash flow.
alter table public.transaction_categories
  add column exclude_from_everyday boolean not null default false;
alter table public.wallet_transactions
  add column exclude_from_everyday_override boolean;

comment on column public.transaction_categories.exclude_from_everyday is
  'Default reporting scope for existing and future transactions without overrides.';
comment on column public.wallet_transactions.exclude_from_everyday_override is
  'True for one-off, false for everyday, NULL to inherit. Ignored on transfers.';

create function private.get_finance_overview_report_v2(
  _ws_id uuid, _actor_id uuid, _start_date date, _end_date date,
  _currency text, _include_confidential boolean, _include_one_off boolean,
  _before_at timestamptz default null, _before_id uuid default null
) returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  zone_name text;
  can_amount boolean;
  can_describe boolean;
  can_category boolean;
  can_list boolean;
  can_manage boolean;
  view_expenses boolean;
  view_incomes boolean;
  starts timestamptz;
  ends timestamptz;
  prior_starts timestamptz;
begin
  if _actor_id is null or _ws_id is null or not coalesce(
    public.has_workspace_permission(_ws_id, _actor_id, 'view_finance_stats'), false
  ) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if _start_date is null or _end_date is null or _end_date - _start_date not between 0 and 365
     or _currency is null or _currency !~ '^[A-Z]{3}$'
     or (_before_at is null) <> (_before_id is null) then
    raise exception 'Invalid report parameters' using errcode = '22023';
  end if;

  select coalesce(nullif(w.timezone, ''), 'UTC') into strict zone_name
    from public.workspaces w where w.id = _ws_id;
  starts := _start_date::timestamp at time zone zone_name;
  ends := (_end_date + 1)::timestamp at time zone zone_name;
  prior_starts := (_start_date - (_end_date - _start_date + 1))::timestamp at time zone zone_name;
  can_amount := _include_confidential is true and public.has_workspace_permission(
    _ws_id, _actor_id, 'view_confidential_amount'
  );
  can_list := public.has_workspace_permission(_ws_id, _actor_id, 'view_transactions');
  can_manage := public.has_workspace_permission(_ws_id, _actor_id, 'manage_finance');
  view_expenses := public.has_workspace_permission(_ws_id, _actor_id, 'view_expenses');
  view_incomes := public.has_workspace_permission(_ws_id, _actor_id, 'view_incomes');
  can_describe := public.has_workspace_permission(_ws_id, _actor_id, 'view_confidential_description');
  can_category := public.has_workspace_permission(_ws_id, _actor_id, 'view_confidential_category');

  return (
    with visible as materialized (
      select t.id, t.wallet_id, t.taken_at, t.amount::numeric as amount,
        (t.taken_at at time zone zone_name)::date as local_day,
        t.taken_at >= starts as in_period,
        coalesce(t.exclude_from_everyday_override, c.exclude_from_everyday, false) as one_off,
        t.exclude_from_everyday_override as override_flag,
        case when not t.is_description_confidential or can_describe then t.description end as description,
        case when not t.is_category_confidential or can_category then c.id end as category_id,
        case when not t.is_category_confidential or can_category then c.name end as category_name
      from public.wallet_transactions t
      join private.workspace_wallets w on w.id = t.wallet_id and w.ws_id = _ws_id
      left join public.transaction_categories c on c.id = t.category_id and c.ws_id = w.ws_id
      where w.currency = _currency
        and t.taken_at >= prior_starts and t.taken_at < ends
        and (not t.is_amount_confidential or can_amount)
        and t.amount is not null
        and not exists (
          select 1 from public.workspace_wallet_transfers l where l.from_transaction_id = t.id
        )
        and not exists (
          select 1 from public.workspace_wallet_transfers l where l.to_transaction_id = t.id
        )
    ), selected as (
      select * from visible where _include_one_off is true or not one_off
    ), daily as (
      select local_day,
        sum(greatest(amount, 0)) as income,
        sum(greatest(-amount, 0)) as expense
      from selected where in_period group by local_day
    ), series as (
      select _start_date + i as period, coalesce(d.income, 0) as total_income,
        coalesce(d.expense, 0) as total_expense
      from generate_series(0, _end_date - _start_date) as days(i)
      left join daily d on d.local_day = _start_date + i
    ), spending as (
      select category_id, category_name, -sum(amount) as expense
      from selected where in_period and amount < 0 group by category_id, category_name
    ), transfers as (
      -- Attribute a move once, in the origin currency and on the origin date.
      select distinct src.id, abs(src.amount::numeric) as amount
      from public.workspace_wallet_transfers l
      join public.wallet_transactions src on src.id = l.from_transaction_id
      join public.wallet_transactions dst on dst.id = l.to_transaction_id
      join private.workspace_wallets a on a.id = src.wallet_id and a.ws_id = _ws_id
      join private.workspace_wallets b on b.id = dst.wallet_id and b.ws_id = _ws_id
      where a.currency = _currency and src.taken_at >= starts and src.taken_at < ends
        and src.amount is not null and dst.amount is not null
        and (can_amount or (not src.is_amount_confidential and not dst.is_amount_confidential))
    ), wallet_windows as (
      -- Match get_wallet_transactions_with_permissions for the two detail lists.
      -- Workspace statistics keep the existing view_finance_stats semantics.
      select wl.wallet_id, min(now() - make_interval(days =>
        public.get_wallet_viewing_window_days(wl.viewing_window, wl.custom_days)
      )) as starts_at
      from public.workspace_roles wr
      join public.workspace_role_members rm on rm.role_id = wr.id
      join public.workspace_role_wallet_whitelist wl on wl.role_id = wr.id
      where wr.ws_id = _ws_id and rm.user_id = _actor_id and not can_manage
      group by wl.wallet_id
    ), details as (
      select id, taken_at, local_day, amount, description, category_name, one_off, override_flag
      from visible v left join wallet_windows win on win.wallet_id = v.wallet_id
      where can_list and in_period
        and (can_manage or taken_at >= win.starts_at)
        and ((not view_expenses and not view_incomes)
          or (view_expenses and amount < 0) or (view_incomes and amount > 0))
    ), capital as (
      select * from details where one_off
        and (_before_at is null or (taken_at, id) < (_before_at, _before_id))
      order by taken_at desc, id desc limit 21
    ), recent as (
      select * from details where _include_one_off is true or not one_off
      order by taken_at desc, id desc limit 5
    )
    select jsonb_build_object(
      'currency', _currency,
      'currencies', (select coalesce(jsonb_agg(distinct currency order by currency), '[]')
        from private.workspace_wallets where ws_id = _ws_id and currency ~ '^[A-Z]{3}$'),
      'included', _include_one_off is true,
      'current', (select jsonb_build_object(
        'total_income', sum(total_income), 'total_expense', sum(total_expense),
        'net_total', sum(total_income - total_expense),
        'data', jsonb_agg(to_jsonb(s) order by period)
      ) from series s),
      'prior', (select jsonb_build_object(
        'total_income', coalesce(sum(greatest(amount, 0)), 0),
        'total_expense', coalesce(sum(greatest(-amount, 0)), 0),
        'net_total', coalesce(sum(amount), 0)
      ) from selected where not in_period),
      'count', (select count(*) from selected where in_period),
      'oneOff', (select jsonb_build_object(
        'total_income', coalesce(sum(greatest(amount, 0)), 0),
        'total_expense', coalesce(sum(greatest(-amount, 0)), 0),
        'net_total', coalesce(sum(amount), 0), 'count', count(*)
      ) from visible where in_period and one_off),
      'transfers', (select jsonb_build_object('amount', coalesce(sum(amount), 0),
        'count', count(*)) from transfers),
      'categories', (select coalesce(jsonb_agg(to_jsonb(s) order by expense desc, category_id), '[]')
        from spending s),
      'capital', (select coalesce(jsonb_agg(to_jsonb(c) order by taken_at desc, id desc), '[]') from capital c),
      'recent', (select coalesce(jsonb_agg(to_jsonb(r) order by taken_at desc, id desc), '[]') from recent r)
    )
  );
end;
$$;

revoke all on function private.get_finance_overview_report_v2(
  uuid, uuid, date, date, text, boolean, boolean, timestamptz, uuid
) from public, anon, authenticated;
grant execute on function private.get_finance_overview_report_v2(
  uuid, uuid, date, date, text, boolean, boolean, timestamptz, uuid
) to service_role;
