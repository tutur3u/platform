-- Pending tuition uses one calendar, the workspace's own time zone, or Vietnam
-- time when the workspace has not chosen one: a class's first and last day, the
-- day of a lesson, the day a student joined, today and the months all follow it.
-- The web form stores class dates as local midnight, which in Vietnam is 17:00
-- UTC the day before, so a class starting on the 1st was billed from the month
-- before and a class ending on the 1st lost its last month. Teach and the phone
-- app store the day itself at 00:00 UTC, which is read as that day in every zone.
-- Lessons and marks after the last day are not billed: a class that ends on
-- 1 August owes only 1 August, and one that ended mid-month stops on that day.
-- Two dates keep their meaning. A mark keeps the day it was saved for, which the
-- attendance trigger ties to its lesson's own zone. The paid-until date of an
-- older invoice is still read in Vietnam time, so no paid month can reopen. When
-- that date falls inside a month, the days before it are paid and not billed,
-- which is also the invoice form's rule.
-- The function is read-only and paid months are still left out before any amount
-- is worked out.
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
declare
  v_class_timezone text;
  v_today date;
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

  -- 'auto', empty and unknown names fall back to Vietnam time.
  select workspace.timezone
  into v_class_timezone
  from public.workspaces workspace
  where workspace.id = p_ws_id;

  if v_class_timezone is null
    or v_class_timezone !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$'
  then
    v_class_timezone := 'Asia/Ho_Chi_Minh';
  end if;

  begin
    perform now() at time zone v_class_timezone;
  exception when invalid_parameter_value then
    v_class_timezone := 'Asia/Ho_Chi_Minh';
  end;

  v_today := (now() at time zone v_class_timezone)::date;

  return query
  with class_days as (
    select
      wug.id,
      wug.name,
      case
        when (wug.starting_date at time zone 'UTC')::time = time '00:00'
          then (wug.starting_date at time zone 'UTC')::date
        else (wug.starting_date at time zone v_class_timezone)::date
      end as starting_day,
      case
        when (wug.ending_date at time zone 'UTC')::time = time '00:00'
          then (wug.ending_date at time zone 'UTC')::date
        else (wug.ending_date at time zone v_class_timezone)::date
      end as ending_day
    from public.workspace_user_groups wug
    where wug.ws_id = p_ws_id
  ),
  user_groups as (
    select distinct
      wugu.user_id,
      wu.full_name as user_name,
      wu.avatar_url as user_avatar_url,
      wug.id as group_id,
      wug.name as group_name,
      greatest(
        coalesce(wug.starting_day, (wugu.created_at at time zone v_class_timezone)::date, v_today),
        coalesce((wugu.created_at at time zone v_class_timezone)::date, v_today)
      ) as starting_date,
      wug.ending_day as ending_date
    from public.workspace_user_groups_users wugu
    join public.workspace_users wu on wu.id = wugu.user_id
    join class_days wug on wug.id = wugu.group_id
    where wugu.role = 'STUDENT'
      and wu.ws_id = p_ws_id
      and wu.archived is not true
  ),
  group_session_dates as (
    select
      session.group_id,
      coalesce(
        array_agg(
          distinct ((session.starts_at at time zone v_class_timezone)::date)
          order by ((session.starts_at at time zone v_class_timezone)::date)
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
      greatest(
        ug.starting_date,
        (li.valid_until at time zone 'Asia/Ho_Chi_Minh')::date
      ) as enrolled_on,
      ug.ending_date as ends_on,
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
          then date_trunc('month', coalesce(ug.starting_date, v_today))::date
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
        least(coalesce(ug.ending_date, v_today), v_today)
      ),
      '1 month'::interval
    ) as month_date
    where month_date <= date_trunc('month', v_today)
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
      and (pm.ends_on is null or session_date::date <= pm.ends_on)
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
      and (pm.ends_on is null or uga.date <= pm.ends_on)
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
