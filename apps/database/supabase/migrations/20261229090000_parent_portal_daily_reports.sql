-- Approved reports reach the parent app from the same places that email them.
-- A class post is a daily report of its own once the student's homework has
-- been ticked and that result approved, which is when its email is sent.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Reports approved before this moment are listed but not offered on their own,
-- so sharing starts with what is written from now on.
alter table private.parent_portal_partners
  add column daily_enabled boolean not null default false,
  add column reports_from timestamptz not null default statement_timestamp();

alter table private.parent_portal_releases
  add column daily_withdrawal uuid,
  add column post_id uuid references private.user_group_posts (id) on delete cascade,
  add constraint parent_portal_releases_post_id_verification_id_key unique (post_id, verification_id),
  drop constraint parent_portal_releases_check,
  add constraint parent_portal_releases_check
    check (num_nonnulls(report_id, attempt_id, metric_id, invoice_id, post_id) = 1);

alter table private.parent_portal_notices
  drop constraint parent_portal_notices_kind_check,
  add constraint parent_portal_notices_kind_check
    check (kind in ('report', 'daily', 'grade', 'invoice', 'announcement'));

-- Why a report cannot be shared, or null once it can.
create function private.parent_portal_report_block(p_approval public.approval_status, p_generation text)
returns text
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select case when p_generation = 'generating' then 'generating'
    when p_approval = 'REJECTED' then 'rejected'
    when p_approval is distinct from 'APPROVED' then 'pending'
    when p_generation is distinct from 'ready' then 'unfinished' end;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_report_block(public.approval_status, text)
  from public, anon, authenticated, service_role;

-- A student's result cannot approve the class post.
create function private.parent_portal_daily_block(p_post public.approval_status, p_check public.approval_status)
returns text
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select case when p_check is null then 'not_ticked'
    when 'REJECTED' in (p_post, p_check) then 'rejected'
    when p_post is distinct from 'APPROVED' then 'pending'
    when p_check = 'SKIPPED' then 'too_old'
    when p_check <> 'APPROVED' then 'pending' end;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_daily_block(public.approval_status, public.approval_status)
  from public, anon, authenticated, service_role;

-- One class post as one family reads it, in the shape of a report's lesson, or
-- null unless this student's result was approved, however long ago.
-- Homework carries its marks, which everyone who can open the post already sees.
-- A mark without a maximum, or above it, is left out until staff correct it.
create function private.parent_portal_daily(p_post_id uuid, p_contact_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'date', (p.created_at at time zone private.parent_portal_time_zone(w.timezone))::date,
    'title', nullif(btrim(p.title), ''),
    'summary', nullif(btrim(left(p.content, 4000)), ''),
    'status', null,
    'feedback', nullif(btrim(left(k.notes, 2000)), ''),
    'homework', coalesce((select jsonb_agg(jsonb_build_object(
        'title', i.item ->> 'title',
        'description', nullif(btrim(i.item ->> 'description'), ''),
        'completed', k.homework_results #> array[i.item ->> 'id', 'completed'],
        'score', case when (k.homework_results #>> array[i.item ->> 'id', 'score'])::numeric
            <= (i.item ->> 'max_score')::numeric then
          trim_scale((k.homework_results #>> array[i.item ->> 'id', 'score'])::numeric)::text end,
        'maxScore', trim_scale((i.item ->> 'max_score')::numeric)::text) order by i.ord)
      from jsonb_array_elements(p.homework_content) with ordinality i(item, ord)), '[]'::jsonb),
    'homeworkCompleted', k.is_completed)
  from private.user_group_posts p
  join private.user_group_post_checks k on k.post_id = p.id and k.user_id = p_contact_id
  join public.workspace_user_groups g on g.id = p.group_id
  join public.workspaces w on w.id = g.ws_id
  where p.id = p_post_id
    and coalesce(private.parent_portal_daily_block(p.post_approval_status, k.approval_status),
      'too_old') = 'too_old';
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_daily(uuid, uuid)
  from public, anon, authenticated, service_role;

-- What staff can offer a family.
notify pgrst, 'reload schema';
commit;
