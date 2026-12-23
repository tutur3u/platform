-- Pending tuition counts a mark without a lesson only when it stands for a
-- lesson of its own: the student has no lesson mark in that class that day, or
-- the class still has a scheduled lesson that day without a mark for them. It
-- counts at most once a day (a unique index allows one such mark). So a lesson
-- marked twice is billed once, a lesson marked absent is not billed, and a second
-- lesson attended the same day still is.
-- packages/users-core/src/lib/user-groups/attendance-marks.ts has the same rule
-- for the invoice screen.
-- Only the attendance_counts step differs from 20261026172000. The function is
-- read-only: no saved mark or invoice changes, and a month a completed invoice
-- covers never reaches this step.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function public.get_pending_invoices_base_guarded(
  p_ws_id uuid,
  p_use_attendance_based boolean default true
)
returns table (
  user_id uuid,
  user_name text,
  user_avatar_url text,
  group_id uuid,
  group_name text,
  month text,
  sessions date[],
  attendance_days integer,
  billable_days integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_catalog.set_config('statement_timeout', '20s', true);

  if coalesce(auth.role(), '') <> 'service_role'
    and (
      auth.uid() is null
      or not public.has_workspace_permission(
        p_ws_id,
        auth.uid(),
        'view_invoices'
      )
    )
  then
    raise exception
      'Unauthorized: User does not have permission to view invoices for workspace %',
      p_ws_id;
  end if;

  return query
  with user_groups as (
    select distinct
      wugu.user_id,
      wu.full_name as user_name,
      wu.avatar_url as user_avatar_url,
      wug.id as group_id,
      wug.name as group_name,
      greatest(
        coalesce(wug.starting_date::date, (wugu.created_at at time zone 'Asia/Ho_Chi_Minh')::date, current_date),
        coalesce((wugu.created_at at time zone 'Asia/Ho_Chi_Minh')::date, current_date)
      ) as starting_date,
      wug.ending_date
    from public.workspace_user_groups_users wugu
    join public.workspace_users wu on wu.id = wugu.user_id
    join public.workspace_user_groups wug on wug.id = wugu.group_id
    where wug.ws_id = p_ws_id
      and wugu.role = 'STUDENT'
      and wu.ws_id = p_ws_id
      and wu.archived is not true
  ),
  group_session_dates as (
    select
      session.group_id,
      coalesce(
        array_agg(
          distinct ((session.starts_at at time zone 'Asia/Ho_Chi_Minh')::date)
          order by ((session.starts_at at time zone 'Asia/Ho_Chi_Minh')::date)
        ),
        array[]::date[]
      ) as sessions
    from private.workspace_user_group_sessions session
    where session.ws_id = p_ws_id
      and session.status = 'scheduled'
    group by session.group_id
  ),
  latest_invoices as (
    select distinct on (fi.customer_id, fig.user_group_id)
      fi.customer_id,
      fig.user_group_id,
      fi.valid_until
    from public.finance_invoices fi
    join public.finance_invoice_user_groups fig on fig.invoice_id = fi.id
    where fi.ws_id = p_ws_id
      and fig.user_group_id is not null
      and fi.valid_until is not null
      and fi.subscription_months is null
      and fi.completed_at is not null
    order by
      fi.customer_id,
      fig.user_group_id,
      fi.valid_until desc,
      fi.created_at desc
  ),
  first_explicit_months as (
    select
      fi.customer_id,
      fig.user_group_id,
      min(covered_month) as first_month
    from public.finance_invoices fi
    join public.finance_invoice_user_groups fig on fig.invoice_id = fi.id
    cross join lateral unnest(fi.subscription_months) as covered_month
    where fi.ws_id = p_ws_id
      and fig.user_group_id is not null
      and fi.subscription_months is not null
      and fi.completed_at is not null
    group by fi.customer_id, fig.user_group_id
  ),
  pending_months as (
    select
      ug.user_id,
      ug.user_name,
      ug.user_avatar_url,
      ug.group_id,
      ug.group_name,
      ug.starting_date as enrolled_on,
      coalesce(gsd.sessions, array[]::date[]) as sessions,
      to_char(month_date, 'YYYY-MM') as month,
      month_date
    from user_groups ug
    left join group_session_dates gsd on gsd.group_id = ug.group_id
    left join latest_invoices li
      on li.customer_id = ug.user_id
      and li.user_group_id = ug.group_id
    left join first_explicit_months fem
      on fem.customer_id = ug.user_id
      and fem.user_group_id = ug.group_id
    cross join lateral (
      select case
        when li.valid_until is null
          then date_trunc('month', coalesce(ug.starting_date, current_date))::date
        else greatest(
          date_trunc('month', li.valid_until at time zone 'Asia/Ho_Chi_Minh')::date,
          fem.first_month
        )
      end as start_month
    ) coverage_start
    cross join lateral generate_series(
      coverage_start.start_month::timestamptz,
      date_trunc(
        'month',
        least(coalesce(ug.ending_date, current_date), current_date)
      ),
      '1 month'::interval
    ) as month_date
    where month_date <= date_trunc('month', current_date)
      and not exists (
        select 1 from public.finance_invoices paid
        join public.finance_invoice_user_groups paid_group on paid_group.invoice_id = paid.id
        where paid.ws_id = p_ws_id and paid.customer_id = ug.user_id
          and paid_group.user_group_id = ug.group_id and paid.completed_at is not null
          and paid.subscription_months @> array[month_date::date]
      )
  ),
  session_counts_per_month as (
    select
      pm.user_id,
      pm.group_id,
      pm.month,
      count(session_date)::integer as total_sessions
    from pending_months pm
    cross join lateral unnest(pm.sessions) as session_date
    where to_char(session_date::date, 'YYYY-MM') = pm.month
      and session_date::date >= pm.enrolled_on
    group by pm.user_id, pm.group_id, pm.month
  ),
  attendance_counts as (
    select
      pm.user_id,
      pm.group_id,
      pm.month,
      count(uga.date)::integer as attendance_days
    from pending_months pm
    left join public.user_group_attendance uga
      on uga.user_id = pm.user_id
      and uga.group_id = pm.group_id
      and to_char(uga.date, 'YYYY-MM') = pm.month
      and uga.date >= pm.enrolled_on
      and uga.status in ('PRESENT', 'LATE')
      and (
        uga.session_id is not null
        or not exists (
          select 1
          from public.user_group_attendance lesson_mark
          where lesson_mark.user_id = uga.user_id
            and lesson_mark.group_id = uga.group_id
            and lesson_mark.date = uga.date
            and lesson_mark.session_id is not null
        )
        or exists (
          select 1
          from private.workspace_user_group_sessions lesson
          where lesson.ws_id = p_ws_id
            and lesson.group_id = uga.group_id
            and lesson.status = 'scheduled'
            and lesson.starts_at >= uga.date - 2
            and lesson.starts_at < uga.date + 3
            and (lesson.starts_at at time zone lesson.start_timezone)::date = uga.date
            and not exists (
              select 1
              from public.user_group_attendance own_mark
              where own_mark.user_id = uga.user_id
                and own_mark.group_id = uga.group_id
                and own_mark.session_id = lesson.id
            )
        )
      )
    group by pm.user_id, pm.group_id, pm.month
  )
  select
    pm.user_id,
    pm.user_name,
    pm.user_avatar_url,
    pm.group_id,
    pm.group_name,
    pm.month,
    pm.sessions,
    coalesce(ac.attendance_days, 0)::integer as attendance_days,
    case
      when p_use_attendance_based then coalesce(ac.attendance_days, 0)::integer
      else coalesce(sc.total_sessions, 0)::integer
    end as billable_days
  from pending_months pm
  left join attendance_counts ac
    on ac.user_id = pm.user_id
    and ac.group_id = pm.group_id
    and ac.month = pm.month
  left join session_counts_per_month sc
    on sc.user_id = pm.user_id
    and sc.group_id = pm.group_id
    and sc.month = pm.month
  where case
    when p_use_attendance_based then coalesce(ac.attendance_days, 0) > 0
    else coalesce(sc.total_sessions, 0) > 0
  end;
end;
$$;

-- Only get_pending_invoices_base may call this function.
revoke all on function public.get_pending_invoices_base_guarded(uuid, boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

notify pgrst, 'reload schema';
