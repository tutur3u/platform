set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Homework given with one class post, in the order teachers list it:
-- [{"id": uuid, "title": text, "description": text|null, "max_score": number|null}].
-- A null max_score means the item is ticked but not marked. The items live on
-- the post, so its audit trail and review revision cover them. Both checks
-- below are NOT VALID so adding them never scans a busy table; a later
-- migration validates them.
alter table private.user_group_posts
  add column homework_content jsonb not null default '[]'::jsonb,
  add constraint user_group_posts_homework_content_check check (
    case when jsonb_typeof(homework_content) = 'array'
      then jsonb_array_length(homework_content) <= 20 else false end) not valid;

-- One student's results by item id:
-- {"<item id>": {"completed": boolean, "score": number|null}}.
-- They share the check's approval, so families see them only once approved.
alter table private.user_group_post_checks
  add column homework_results jsonb not null default '{}'::jsonb,
  add constraint user_group_post_checks_homework_results_check
    check (jsonb_typeof(homework_results) = 'object') not valid;

create or replace trigger zz_report_review_revision
  before insert or update on private.user_group_posts
  for each row execute function private.advance_report_review_revision(
    'title', 'content', 'notes', 'group_id', 'creator_id', 'post_approval_status',
    'approved_by', 'approved_at', 'rejected_by', 'rejected_at', 'rejection_reason',
    'homework_content');
create or replace trigger zz_report_review_revision
  before insert or update on private.user_group_post_checks
  for each row execute function private.advance_report_review_revision(
    'post_id', 'user_id', 'notes', 'is_completed', 'approval_status',
    'approved_by', 'approved_at', 'rejected_by', 'rejected_at', 'rejection_reason',
    'homework_results');

-- What a teacher says about one test or mark. It is a draft for staff: a
-- guardian reads only the copy staff share with that guardian.
create table private.parent_portal_exam_comments (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  student_id uuid not null references public.users(id) on delete cascade,
  attempt_id uuid references public.course_test_attempts(id) on delete cascade,
  metric_id uuid references public.user_group_metrics(id) on delete cascade,
  comment text not null check (btrim(comment) <> '' and char_length(comment) <= 2000),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default statement_timestamp(),
  constraint parent_portal_exam_comments_source check (num_nonnulls(attempt_id, metric_id) = 1),
  constraint parent_portal_exam_comments_attempt unique (attempt_id, student_id),
  constraint parent_portal_exam_comments_metric unique (metric_id, student_id)
);
create index parent_portal_exam_comments_ws_idx on private.parent_portal_exam_comments (ws_id);
create index parent_portal_exam_comments_student_idx on private.parent_portal_exam_comments (student_id);
create index parent_portal_exam_comments_updated_by_idx on private.parent_portal_exam_comments (updated_by);
alter table private.parent_portal_exam_comments enable row level security;
revoke all on table private.parent_portal_exam_comments
  from public, anon, authenticated, service_role;

-- The comment one guardian reads with one shared test or mark, as staff
-- shared it. Later edits stay with staff until they share the comment again.
create table private.parent_portal_shared_comments (
  release_id uuid primary key
    references private.parent_portal_releases(id) on delete cascade,
  comment text not null check (btrim(comment) <> '' and char_length(comment) <= 2000),
  shared_at timestamptz not null default statement_timestamp(),
  shared_by uuid not null
);
alter table private.parent_portal_shared_comments enable row level security;
revoke all on table private.parent_portal_shared_comments
  from public, anon, authenticated, service_role;
-- The guardian read runs with the web server's own rights.
grant select on table private.parent_portal_shared_comments to service_role;

-- Save or clear the draft comment on one test or mark of one verified family.
-- A blank comment clears it. No guardian reads the draft.
create function private.staff_parent_portal_comment(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid,
  p_kind text, p_source_id uuid, p_comment text
) returns text
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  cleaned text := nullif(btrim(p_comment), '');
begin
  if p_kind is null or p_kind not in ('attempt', 'metric') or p_source_id is null
     or char_length(cleaned) > 2000 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  select * into family from private.parent_portal_verifications
  where id = p_verification_id and partner = p_partner and ws_id = p_ws_id
    and revoked_at is null
  for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if p_actor is null or p_actor in (family.parent_id, family.student_id) then
    raise exception 'parent_portal_self_publication' using errcode = '42501';
  end if;
  if not private.parent_portal_family_ready(family.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;
  if not exists (
    select 1 from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
    where p.kind = p_kind and p.source_id = p_source_id and p.release_state <> 'unavailable'
  ) then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;

  if cleaned is null then
    delete from private.parent_portal_exam_comments c
    where c.student_id = family.student_id
      and ((p_kind = 'attempt' and c.attempt_id = p_source_id)
        or (p_kind = 'metric' and c.metric_id = p_source_id));
  elsif p_kind = 'attempt' then
    insert into private.parent_portal_exam_comments
      (ws_id, student_id, attempt_id, comment, updated_by)
    values (p_ws_id, family.student_id, p_source_id, cleaned, p_actor)
    on conflict (attempt_id, student_id) do update
      set comment = excluded.comment, updated_by = excluded.updated_by,
        updated_at = statement_timestamp();
  else
    insert into private.parent_portal_exam_comments
      (ws_id, student_id, metric_id, comment, updated_by)
    values (p_ws_id, family.student_id, p_source_id, cleaned, p_actor)
    on conflict (metric_id, student_id) do update
      set comment = excluded.comment, updated_by = excluded.updated_by,
        updated_at = statement_timestamp();
  end if;
  return cleaned;
end;
$$;

-- Share the saved comment on one test or mark with this guardian only, or stop
-- sharing it when p_comment is null. The item itself must already be shared,
-- and the text must be the saved draft, so staff share exactly what they saw.
create function private.staff_parent_portal_share_comment(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid,
  p_kind text, p_source_id uuid, p_comment text
) returns text
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  released uuid;
begin
  if p_kind is null or p_kind not in ('attempt', 'metric') or p_source_id is null then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  select * into family from private.parent_portal_verifications
  where id = p_verification_id and partner = p_partner and ws_id = p_ws_id
    and revoked_at is null
  for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if p_actor is null or p_actor in (family.parent_id, family.student_id) then
    raise exception 'parent_portal_self_publication' using errcode = '42501';
  end if;
  select r.id into released from private.parent_portal_releases r
  where r.verification_id = family.id and r.revoked_at is null
    and ((p_kind = 'attempt' and r.attempt_id = p_source_id)
      or (p_kind = 'metric' and r.metric_id = p_source_id))
  for update;
  if not found then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  if p_comment is null then
    delete from private.parent_portal_shared_comments where release_id = released;
    return null;
  end if;

  if not private.parent_portal_family_ready(family.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;
  if not exists (
    select 1 from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
    where p.release_id = released and p.release_state = 'published'
  ) or not exists (
    select 1 from private.parent_portal_exam_comments c
    where c.student_id = family.student_id and c.comment = p_comment
      and ((p_kind = 'attempt' and c.attempt_id = p_source_id)
        or (p_kind = 'metric' and c.metric_id = p_source_id))
  ) then
    raise exception 'parent_portal_preview_stale' using errcode = '40001';
  end if;
  insert into private.parent_portal_shared_comments (release_id, comment, shared_by)
  values (released, p_comment, p_actor)
  on conflict (release_id) do update
    set comment = excluded.comment, shared_by = excluded.shared_by,
      shared_at = statement_timestamp();
  return p_comment;
end;
$$;

-- The guardian read, with the shared comment as the feedback of a test or
-- mark. A monthly report keeps its own feedback.
create or replace function private.read_partner_parent_portal(
  p_partner text, p_parent_id uuid, p_child_id uuid default null
) returns jsonb
language sql stable security invoker
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  with tenant as materialized (
    select p.partner, p.ws_id
    from private.parent_portal_partners p
    join public.workspaces w on w.id = p.ws_id
    where p.partner = p_partner and p.enabled and w.personal is false
      and w.deleted is false
      and not exists (
        select 1 from public.user_suspensions s
        where s.user_id = p_parent_id and s.lifted_at is null
          and (s.expires_at is null or s.expires_at > statement_timestamp())
      )
      and (select count(*) = 1 and bool_and(lower(btrim(cfg.value)) = 'true')
           from public.list_workspace_secret_config(p.ws_id) cfg
           where cfg.name = 'ENABLE_EDUCATION')
  ), children as materialized (
    select v.id, v.ws_id, v.student_id, v.contact_id, v.verified_at,
      jsonb_build_object('id', v.id, 'name',
        coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), ''))) as child
    from tenant t
    join private.parent_portal_verifications v
      on v.partner = t.partner and v.ws_id = t.ws_id
    join public.tulearn_parent_student_links l
      on l.id = v.link_id and l.ws_id = v.ws_id and l.parent_user_id = v.parent_id
      and l.student_workspace_user_id = v.contact_id
      and l.student_platform_user_id = v.student_id and l.accepted_at = v.accepted_at
    join public.workspace_users c on c.id = v.contact_id and c.ws_id = v.ws_id
    join public.workspace_user_linked_users a on a.virtual_user_id = v.contact_id
      and a.platform_user_id = v.student_id and a.ws_id = v.ws_id
    where v.parent_id = p_parent_id and v.revoked_at is null
      and v.verified_at <= statement_timestamp() and a.created_at <= v.accepted_at
      and not exists (
        select 1 from public.workspace_user_linked_users other_binding
        where other_binding.ws_id = v.ws_id and other_binding.virtual_user_id = v.contact_id
          and other_binding.platform_user_id <> v.student_id
      )
      and l.status = 'active' and l.revoked_at is null
      and c.archived is false and (c.archived_until is null or c.archived_until <= statement_timestamp())
      and (p_child_id is null or v.id = p_child_id)
    order by v.id limit 100
  ), released as (
    select r.id, r.published_at, r.report_id, r.report_revision, r.attempt_id,
      r.metric_id, r.invoice_id, r.source_sha256,
      c.contact_id, c.student_id, c.ws_id
    from children c join private.parent_portal_releases r on r.verification_id = c.id
    where c.id = p_child_id and r.revoked_at is null
      and r.published_at between c.verified_at and statement_timestamp()
      and r.published_by not in (p_parent_id, c.student_id)
  ), learning as (
    select r.id, r.published_at, r.ws_id, r.contact_id, m.group_id,
      m.title, m.content as result, trim_scale(m.score::numeric)::text as grade, m.feedback,
      r.source_sha256
    from released r join private.external_user_monthly_reports m
      on m.id = r.report_id and m.user_id = r.contact_id and m.review_revision = r.report_revision
    where m.report_approval_status = 'APPROVED' and m.generation_status = 'ready'
      and m.delivery_status = 'sent' and m.delivered_at <= r.published_at
      and m.approved_at <= m.delivered_at
    union all
    select r.id, r.published_at, r.ws_id, r.contact_id, t.course_id,
      t.name, null, trim_scale(a.score::numeric)::text,
      (select s.comment from private.parent_portal_shared_comments s where s.release_id = r.id), r.source_sha256
    from released r join public.course_test_attempts a
      on a.id = r.attempt_id and a.user_id = r.student_id
    join public.course_tests t on t.id = a.test_id
    where t.is_published and t.is_score_published
      and a.submitted_at <= r.published_at and a.score is not null
    union all
    select r.id, r.published_at, r.ws_id, r.contact_id, m.group_id,
      m.name, null, trim_scale(mark.value::numeric)::text,
      (select s.comment from private.parent_portal_shared_comments s where s.release_id = r.id), r.source_sha256
    from released r join public.user_group_metrics m on m.id = r.metric_id and m.ws_id = r.ws_id
    join public.user_indicators mark on mark.indicator_id = m.id and mark.user_id = r.contact_id
    where mark.value is not null and mark.created_at <= r.published_at
  ), results as (
    select x.id, x.published_at, jsonb_build_object(
      'id', x.id, 'title', x.title, 'result', x.result, 'grade', x.grade,
      'feedback', x.feedback, 'publishedAt', x.published_at
    ) as item
    from learning x join public.workspace_user_groups g
      on g.id = x.group_id and g.ws_id = x.ws_id
    join public.workspace_user_groups_users member
      on member.group_id = g.id and member.user_id = x.contact_id and member.role = 'STUDENT'
    where g.is_course_published and not g.archived and g.is_guest is false
      and nullif(btrim(x.title), '') is not null
      and (x.source_sha256 is null or x.source_sha256 =
        sha256(convert_to(jsonb_build_array(x.title, x.grade)::text, 'UTF8')))
    order by x.published_at desc, x.id limit 50
  ), amounts as (
    select r.id, r.published_at, r.source_sha256,
      trim_scale(i.price::numeric + i.total_diff::numeric)::text as amount,
      trim_scale(i.paid_amount::numeric)::text as paid, upper(w.currency) as currency
    from released r join public.finance_invoices i
      on i.id = r.invoice_id and i.ws_id = r.ws_id and i.customer_id = r.contact_id
    join private.workspace_wallets w on w.id = i.wallet_id and w.ws_id = r.ws_id
    join public.transaction_categories cat on cat.id = i.category_id and cat.ws_id = r.ws_id
    where i.created_at <= r.published_at and w.archived_at is null
      and upper(w.currency) ~ '^[A-Z]{3}$'
  ), invoices as (
    select id, published_at, jsonb_build_object(
      'id', id, 'amount', amount, 'paidAmount', paid, 'currency', currency, 'publishedAt', published_at
    ) as item
    from amounts
    where source_sha256 = sha256(convert_to(jsonb_build_array(amount, paid, currency)::text, 'UTF8'))
    order by published_at desc, id limit 50
  )
  select case
    when p_child_id is null then jsonb_build_object('children',
      coalesce((select jsonb_agg(child order by id) from children), '[]'::jsonb))
    when not exists (select 1 from children) then jsonb_build_object('child', null)
    else jsonb_build_object(
      'child', (select child from children),
      'results', coalesce((select jsonb_agg(item order by published_at desc, id) from results), '[]'::jsonb),
      'invoices', coalesce((select jsonb_agg(item order by published_at desc, id) from invoices), '[]'::jsonb)
    )
  end;
$$;

-- The staff preview, with the draft comment as the feedback of a test or mark.
create or replace function private.staff_parent_portal_preview_details(
  p_partner text, p_ws_id uuid, p_verification_id uuid,
  p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean,
  p_kind text default null,
  p_limit integer default 100, p_offset integer default 0
) returns table (
  kind text, source_id uuid, title text, grade text, amount text,
  paid_amount text, currency text, digest text, release_id uuid,
  release_state text, published_at timestamptz, result text,
  feedback text, invoice_created_at timestamptz, total_items bigint,
  learning_used bigint, invoices_used bigint
)
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  tenant text := private.parent_portal_partner_state(p_partner, p_ws_id);
begin
  if (p_kind is not null and p_kind not in ('report', 'attempt', 'metric', 'invoice'))
     or p_include_invoices is null or p_include_reports is null
     or p_include_scores is null
     or p_limit is null or p_limit not between 1 and 200
     or p_offset is null or p_offset < 0 then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
  if tenant = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  elsif tenant = 'missing' then
    return;
  end if;
  if p_verification_id is null or not exists (
    select 1 from private.parent_portal_verifications v
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null
  ) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;

  return query
  with items as (
    select p.* from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
    where (p_include_invoices or p.kind <> 'invoice')
      and (p_include_reports or p.kind <> 'report')
      and (p_include_scores or p.kind not in ('attempt', 'metric'))
  ), matched as materialized (
    select i.* from items i where p_kind is null or i.kind = p_kind
  ), counted as (
    select count(*) as n from matched
  ), paged as materialized (
    select x.* from matched x order by x.kind, x.title nulls last, x.source_id
    limit p_limit offset p_offset
  ), used as (
    select count(*) filter (where r.invoice_id is null) as learning,
      count(*) filter (where r.invoice_id is not null) as invoices
    from private.parent_portal_releases r
    join private.parent_portal_verifications v on v.id = r.verification_id
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null and r.revoked_at is null
  ), rows_out as (
    select pr.kind, pr.source_id, pr.title, pr.grade, pr.amount, pr.paid_amount,
      pr.currency, pr.digest, pr.release_id, pr.release_state, pr.published_at,
      m.content::text as result, coalesce(m.feedback::text, note.comment) as feedback,
      inv.created_at as invoice_created_at,
      (select cn.n from counted cn)::bigint as total_items,
      case when p_include_reports and p_include_scores
        then u.learning::bigint else null end as learning_used,
      case when p_include_invoices then u.invoices::bigint else null end as invoices_used
    from paged pr
    cross join used u
    left join private.parent_portal_verifications f
      on f.id = p_verification_id and f.ws_id = p_ws_id and f.partner = p_partner
      and f.revoked_at is null
    left join private.external_user_monthly_reports m
      on pr.kind = 'report' and pr.release_state <> 'unavailable'
      and m.id = pr.source_id and m.user_id = f.contact_id
    left join public.finance_invoices inv
      on pr.kind = 'invoice' and pr.release_state <> 'unavailable'
      and inv.id = pr.source_id and inv.ws_id = f.ws_id and inv.customer_id = f.contact_id
    left join private.parent_portal_exam_comments note
      on pr.kind in ('attempt', 'metric') and pr.release_state <> 'unavailable'
      and note.student_id = f.student_id
      and pr.source_id = coalesce(note.attempt_id, note.metric_id)
  )
  select r.kind, r.source_id, r.title, r.grade, r.amount, r.paid_amount,
    r.currency, r.digest, r.release_id, r.release_state, r.published_at,
    r.result, r.feedback, r.invoice_created_at, r.total_items,
    r.learning_used, r.invoices_used
  from rows_out r
  union all
  -- Preserve total_items and guardian slot usage when a filter or offset is empty.
  select null::text, null::uuid, null::text, null::text, null::text, null::text,
    null::text, null::text, null::uuid, null::text, null::timestamptz,
    null::text, null::text, null::timestamptz,
    cn.n::bigint,
    case when p_include_reports and p_include_scores
      then u.learning::bigint else null end,
    case when p_include_invoices then u.invoices::bigint else null end
  from counted cn
  cross join used u
  where not exists (select 1 from paged)
  order by 1 nulls last, 3 nulls last, 2 nulls last;
end;
$$;


revoke all on function
  private.staff_parent_portal_comment(text, uuid, uuid, uuid, text, uuid, text),
  private.staff_parent_portal_share_comment(text, uuid, uuid, uuid, text, uuid, text),
  private.read_partner_parent_portal(text, uuid, uuid),
  private.staff_parent_portal_preview_details(text, uuid, uuid, boolean, boolean, boolean, text, integer, integer)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_comment(text,uuid,uuid,uuid,text,uuid,text) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_comment(text, uuid, uuid, uuid, text, uuid, text)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_share_comment(text, uuid, uuid, uuid, text, uuid, text)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_portal(text,uuid,uuid) review=service-role-parent-portal-read
grant execute on function private.read_partner_parent_portal(text, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_preview_details(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-staff-preview
grant execute on function
  private.staff_parent_portal_preview_details(text, uuid, uuid, boolean, boolean, boolean, text, integer, integer)
  to service_role;
