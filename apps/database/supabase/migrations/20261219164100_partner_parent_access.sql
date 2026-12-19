set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Empty by design. Only a trusted provisioning process can write these rows.
create table private.parent_portal_partners (
  partner text primary key check (partner ~ '^[a-z][a-z0-9-]{0,47}$'),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  enabled boolean not null default false,
  unique (ws_id, partner)
);

-- Pin the verified identities so a contact merge or reassignment cannot
-- transfer consent. The opaque verification id is the app's child handle.
create table private.parent_portal_verifications (
  id uuid primary key default gen_random_uuid(),
  partner text not null,
  ws_id uuid not null,
  link_id uuid not null references public.tulearn_parent_student_links(id) on delete cascade,
  parent_id uuid not null,
  student_id uuid not null check (student_id <> parent_id),
  contact_id uuid not null,
  accepted_at timestamptz not null,
  verified_at timestamptz not null check (verified_at >= accepted_at),
  verified_by uuid not null check (verified_by not in (parent_id, student_id)),
  revoked_at timestamptz,
  foreign key (ws_id, partner) references private.parent_portal_partners(ws_id, partner)
    on delete cascade,
  unique (link_id, partner, accepted_at)
);
create index parent_portal_by_parent
  on private.parent_portal_verifications(ws_id, partner, parent_id, id);

-- One explicit release per verified family and source. No report bodies,
-- contact details or financial records are copied to the portal tables.
create table private.parent_portal_releases (
  id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references private.parent_portal_verifications(id) on delete cascade,
  report_id uuid references private.external_user_monthly_reports(id) on delete cascade,
  report_revision bigint check (report_revision > 0),
  attempt_id uuid references public.course_test_attempts(id) on delete cascade,
  metric_id uuid references public.user_group_metrics(id) on delete cascade,
  -- Bind non-versioned sources to the exact fields released for this family.
  source_sha256 bytea check (octet_length(source_sha256) = 32),
  invoice_id uuid references public.finance_invoices(id) on delete cascade,
  published_at timestamptz not null,
  published_by uuid not null,
  revoked_at timestamptz,
  check (num_nonnulls(report_id, attempt_id, metric_id, invoice_id) = 1),
  check ((report_id is null) = (report_revision is null)),
  check ((report_id is null) = (source_sha256 is not null)),
  unique (report_id, verification_id),
  unique (metric_id, verification_id),
  unique (attempt_id, verification_id),
  unique (invoice_id, verification_id)
);
create index parent_portal_by_verification
  on private.parent_portal_releases(verification_id, published_at desc, id);

alter table private.parent_portal_partners enable row level security;
alter table private.parent_portal_verifications enable row level security;
alter table private.parent_portal_releases enable row level security;

revoke all on table private.parent_portal_partners, private.parent_portal_verifications,
  private.parent_portal_releases from public, anon, authenticated, service_role;
grant select on table private.parent_portal_partners, private.parent_portal_verifications,
  private.parent_portal_releases to service_role;

-- The server supplies the fixed route partner and authenticated subject.
-- Consent, publication and payload are evaluated in a single snapshot.
create function private.read_partner_parent_portal(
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
      t.name, null, trim_scale(a.score::numeric)::text, null, r.source_sha256
    from released r join public.course_test_attempts a
      on a.id = r.attempt_id and a.user_id = r.student_id
    join public.course_tests t on t.id = a.test_id
    where t.is_published and t.is_score_published
      and a.submitted_at <= r.published_at and a.score is not null
    union all
    select r.id, r.published_at, r.ws_id, r.contact_id, m.group_id,
      m.name, null, trim_scale(mark.value::numeric)::text, null, r.source_sha256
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

revoke all on function private.read_partner_parent_portal(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_portal(text,uuid,uuid) review=service-role-parent-portal-read
grant execute on function private.read_partner_parent_portal(text, uuid, uuid) to service_role;
