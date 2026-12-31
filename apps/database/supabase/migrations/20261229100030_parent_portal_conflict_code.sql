-- Rollback: apps/database/rollbacks/20261229100030_parent_portal_conflict_code.rollback.sql
--
-- An outdated parent portal preview is a conflict (PT409, HTTP 409), like an
-- outdated receipt in staff_parent_portal_undo_release. Only the error code
-- differs from the earlier versions of these functions.
-- Needs a Web version that accepts PT409. Applying this file again changes
-- nothing.

begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Stop if a function is not one of the two versions this change knows.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $guard$
declare
  changed text;
begin
  select v.name into changed
  from (values
      ('private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean)',
       '5c0f01b253d6a83f8cd068a1899d442c3fecbb5f9533c6be0dbebefd0bcfc6df',
       'edf14516252a6f910feb194f44581c923f3a405341620b12c398527f9d818ada'),
      ('private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text)',
       'ca7dcfc646b5a2b2a8a892375c40a0b15881f0ab25665e0a3f2823d58e9eb0bc',
       '9fe3bb221fe307c9f65d606525cc7301a6bffedb000a07e8d020f701b54a3418'),
      ('private.parent_portal_publish_reviewed(text,uuid,uuid,uuid,jsonb)',
       '5791b3613c9e130e4250911a98ca0e2d726afcae4201a58ba56c95a8b7162478',
       '69b17729ffc3971462d4567456b1621aaf168641c2135ca2256b64f46b4fde7f')
  ) v(name, before, after)
  left join pg_proc p on p.oid = to_regprocedure(v.name)
  where encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') is null
     or encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') not in (v.before, v.after)
  limit 1;
  if changed is not null then
    raise exception 'unexpected version of %', changed using errcode = '55000';
  end if;
end;
$guard$;

create or replace function private.staff_parent_portal_publish_with_details(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid, p_items jsonb,
  p_include_scores boolean, p_include_posts boolean, p_include_attendance boolean
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  prior uuid[];
  detailed jsonb;
  written integer;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  -- A stale version must not disclose whether an unrelated family is active.
  if exists (
    select from jsonb_array_elements(p_items) it
    where it ?| array['releaseId','allowedKinds']
      or exists (select from unnest(array['includeScores','includePosts','includeAttendance']) flag
        where it ? flag and jsonb_typeof(it -> flag) is distinct from 'boolean')
  ) then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if p_include_scores is null
     or p_include_posts is null or p_include_attendance is null then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if not private.parent_portal_items_in_groups(p_partner,p_ws_id,p_verification_id,p_items,
    private.parent_portal_staff_groups(p_ws_id,p_actor,
      array(select distinct i ->> 'kind' from jsonb_array_elements(p_items) i),null)) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  perform 1 from private.parent_portal_verifications v
  where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
    and v.revoked_at is null for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  select array(select r.id from private.parent_portal_releases r
    where r.verification_id = p_verification_id and r.revoked_at is null for update) into prior;
  -- Lock revoked rows too. A preview with no release must still have none.
  perform 1 from private.parent_portal_releases where verification_id = p_verification_id for update;
  if exists (
    select from jsonb_array_elements(p_items) it
    left join private.parent_portal_releases r on r.verification_id = p_verification_id
      and (it->>'id')::uuid = case it->>'kind' when 'report' then r.report_id
        when 'invoice' then r.invoice_id when 'metric' then r.metric_id when 'attempt' then r.attempt_id
        when 'daily' then r.post_id end
    where not (it ? 'expectedVersion') or (it->>'expectedVersion')::uuid is distinct from coalesce(r.publication_version,r.id)
  ) then
    raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
  end if;
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'kind', it->>'kind', 'id', it->>'id', 'digest', it->>'digest',
    'recordsDigest', case when it->>'kind' = 'report' then it->>'attachmentDigest' end,
    'detailsDigest', case when it->>'kind' = 'invoice' then it->>'attachmentDigest' end,
    'includeScores', false, 'includePosts', p_include_posts, 'includeAttendance', p_include_attendance)))
  into detailed from jsonb_array_elements(p_items) it;
  written := private.parent_portal_publish_reviewed(p_partner, p_ws_id, p_verification_id, p_actor, detailed);
  return jsonb_build_object('published', written, 'added', coalesce((
    select jsonb_agg(jsonb_build_object('releaseId', r.id, 'version', r.publication_version))
    from private.parent_portal_releases r where r.verification_id = p_verification_id
      and r.revoked_at is null and r.id <> all(prior) and r.published_by = p_actor
  ), '[]'::jsonb));
end;
$$;
revoke all on function private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean) to service_role;

CREATE OR REPLACE FUNCTION private.staff_parent_portal_share_comment(p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid, p_kind text, p_source_id uuid, p_comment text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  family private.parent_portal_verifications%rowtype;
  released uuid;
begin
  if p_kind is null or p_kind not in ('attempt', 'metric') or p_source_id is null then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'missing' then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  elsif private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if public.has_workspace_permission(p_ws_id,p_actor,'update_user_groups_scores') is not true then
    raise exception 'parent_portal_forbidden' using errcode = '42501';
  end if;
  if not private.staff_parent_portal_within(p_partner,p_ws_id,p_verification_id,
       jsonb_build_array(jsonb_build_object('kind',p_kind,'id',p_source_id)),null,p_actor) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  select * into family from private.parent_portal_verifications
  where id = p_verification_id and partner = p_partner and ws_id = p_ws_id
    and revoked_at is null
  for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if p_actor is null or p_actor in (family.parent_id, family.student_id)
     or private.parent_portal_own_family(p_ws_id, family.contact_id, p_actor) then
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
    where (c.student_id = family.student_id
        or (family.student_id is null and c.contact_id = family.contact_id))
      and c.comment = p_comment
      and ((p_kind = 'attempt' and c.attempt_id = p_source_id)
        or (p_kind = 'metric' and c.metric_id = p_source_id))
  ) then
    raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
  end if;
  insert into private.parent_portal_shared_comments (release_id, comment, shared_by)
  values (released, p_comment, p_actor)
  on conflict (release_id) do update
    set comment = excluded.comment, shared_by = excluded.shared_by,
      shared_at = statement_timestamp();
  return p_comment;
end;
$function$;
revoke all on function private.staff_parent_portal_share_comment(text, uuid, uuid, uuid, text, uuid, text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_share_comment(text, uuid, uuid, uuid, text, uuid, text) to service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_publish_reviewed(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid, p_items jsonb
) returns integer
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  src record;
  written integer := 0;
  released uuid;
  copied jsonb;
  learning_used bigint;
  invoices_used bigint;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if exists (
    select from jsonb_array_elements(p_items) it
    where it ?| array['releaseId','allowedKinds']
      or exists (select from unnest(array['includeScores','includePosts','includeAttendance']) flag
        where it ? flag and jsonb_typeof(it -> flag) is distinct from 'boolean')
  ) then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if (select count(distinct (it.value ->> 'kind') || '/' || lower(it.value ->> 'id'))
      from jsonb_array_elements(p_items) it) <> jsonb_array_length(p_items) then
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
  if p_actor is null or p_actor in (family.parent_id, family.student_id)
     or private.parent_portal_own_family(p_ws_id, family.contact_id, p_actor) then
    raise exception 'parent_portal_self_publication' using errcode = '42501';
  end if;
  if not private.parent_portal_items_in_groups(p_partner,p_ws_id,p_verification_id,p_items,
    private.parent_portal_staff_groups(p_ws_id,p_actor,
      array(select i ->> 'kind' from jsonb_array_elements(p_items) i
        union select 'posts' from jsonb_array_elements(p_items) i where i ->> 'includePosts' = 'true'
        union select 'attendance' from jsonb_array_elements(p_items) i where i ->> 'includeAttendance' = 'true'
        union select 'metric' from jsonb_array_elements(p_items) i where i ->> 'includeScores' = 'true'),null)) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if not private.parent_portal_family_ready(family.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;

  -- Serialize review with withdrawal. Compare the reviewed token while
  -- keeping the original source digest for snapshots and release reads.
  perform 1 from private.parent_portal_releases where verification_id=family.id for update;
  if exists (select from jsonb_array_elements(p_items) it where it ->> 'kind' = 'daily')
     and not exists (select from private.parent_portal_partners flag
       where flag.partner = p_partner and flag.ws_id = p_ws_id and flag.daily_enabled) then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  for src in
    with cur as materialized (
      select p.*, private.parent_portal_review_digest(p.digest, family.verified_at,
        coalesce(r.publication_version,r.id)) as reviewed
      from private.parent_portal_preview_source(p_partner, p_ws_id, p_verification_id) p
      left join private.parent_portal_releases r on r.id=p.release_id
    )
    select it.ord, it.value ->> 'digest' as want,
      lower(it.value ->> 'recordsDigest') as want_records,
      lower(it.value ->> 'detailsDigest') as want_details,
      coalesce((it.value ->> 'includeScores')::boolean, false) as scores,
      coalesce((it.value ->> 'includePosts')::boolean, false) as posts,
      coalesce((it.value ->> 'includeAttendance')::boolean, false) as attendance,
      c.kind, c.source_id, c.digest, c.reviewed, c.release_id, c.release_state
    from jsonb_array_elements(p_items) with ordinality it(value, ord)
    left join cur c
      on c.kind = it.value ->> 'kind' and c.source_id::text = lower(it.value ->> 'id')
    order by it.ord
  loop
    if src.source_id is null or src.release_state = 'unavailable' then
      raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
    end if;
    if src.reviewed is distinct from lower(src.want) then
      raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
    end if;
    if src.kind = 'invoice' and src.want_details is not null then
      copied := private.parent_portal_invoice_details(src.source_id);
      if private.parent_portal_records_digest(copied) is distinct from src.want_details then
        raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
      end if;
    end if;
    if src.release_state = 'published' and (
      src.kind <> 'invoice' or src.want_details is null or exists (
        select 1 from private.parent_portal_invoice_copies c
        where c.release_id = src.release_id and c.details = copied)
    ) then
      continue;
    end if;

    if src.kind = 'report' then
      insert into private.parent_portal_releases as r
        (verification_id, report_id, report_revision, published_at, published_by)
      select family.id, m.id, m.review_revision, statement_timestamp(), p_actor
      from private.external_user_monthly_reports m
      where m.id = src.source_id
        and encode(sha256(convert_to(m.review_revision::text, 'UTF8')), 'hex') = src.digest
      on conflict (report_id, verification_id) do update
        set report_revision = excluded.report_revision, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null
      returning r.id into released;
      if not found then
        raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
      end if;
      delete from private.parent_portal_report_records where release_id = released;
      if src.want_records is not null then
        copied := private.parent_portal_limit_records(
          private.parent_portal_build_report_records(src.source_id, family.id),
          src.scores, src.posts, src.attendance);
        if private.parent_portal_records_digest(copied) is distinct from src.want_records then
          raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
        end if;
        insert into private.parent_portal_report_records (release_id, report_revision, records)
        select r.id, r.report_revision, copied
        from private.parent_portal_releases r where r.id = released;
      end if;
    elsif src.kind = 'attempt' then
      insert into private.parent_portal_releases as r
        (verification_id, attempt_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (attempt_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null;
    elsif src.kind = 'metric' then
      insert into private.parent_portal_releases as r
        (verification_id, metric_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (metric_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null;
    elsif src.kind = 'daily' then
      insert into private.parent_portal_releases as r
        (verification_id, post_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (post_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null;
    else
      insert into private.parent_portal_releases as r
        (verification_id, invoice_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (invoice_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null
      returning r.id into released;
      delete from private.parent_portal_invoice_copies where release_id = released;
      if src.want_details is not null then
        insert into private.parent_portal_invoice_copies (release_id, details)
        values (released, copied);
      end if;
    end if;
    written := written + 1;
  end loop;

  if written > 0 then
    -- Daily reports have a list of their own that shows the newest.
    select count(*) filter (where r.invoice_id is null and r.post_id is null),
      count(*) filter (where r.invoice_id is not null)
    into learning_used, invoices_used
    from private.parent_portal_releases r
    where r.verification_id = family.id and r.revoked_at is null;
    if learning_used > 50 or invoices_used > 50 then
      raise exception 'parent_portal_guardian_limit' using errcode = '54000';
    end if;
  end if;
  return written;
end;
$$;
revoke all on function private.parent_portal_publish_reviewed(text, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;

commit;
