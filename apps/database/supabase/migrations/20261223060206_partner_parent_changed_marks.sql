set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Saved or built records as they are read: marks withdrawn from the family are
-- gone, and a mark carries its comment only while staff share it. Staff are
-- also told which marks have a comment the family does not get.
-- A family never reads two values of one mark. When a mark's value differs from
-- the copy in a report, or the mark has no value any more, the report leaves it
-- out, as Grades does. Once staff share the new value, the report shows it. A
-- test score shows only while staff publish the test and its scores.
-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_visible_records(
  p_records jsonb, p_verification_id uuid, p_for_staff boolean
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select case when jsonb_typeof(p_records -> 'marks') is distinct from 'array' then p_records
    else jsonb_set(p_records, '{marks}', coalesce((
      select jsonb_agg((k.mark - 'source')
        || case when live.value = k.mark ->> 'value' then '{}'::jsonb
           else jsonb_build_object('name', live.name, 'value', live.value, 'unit', live.unit) end
        || jsonb_build_object('feedback', shared.comment)
        || case when p_for_staff then jsonb_build_object('commentNotShared',
             shared.comment is null and exists (
               select 1 from private.parent_portal_exam_comments c
               join private.parent_portal_verifications v
                 on v.id = p_verification_id and v.student_id = c.student_id
               where k.source in (c.attempt_id, c.metric_id)))
           else '{}'::jsonb end
        order by k.ord)
      from (
        select m.mark, m.ord, (m.mark ->> 'source')::uuid as source
        from jsonb_array_elements(p_records -> 'marks') with ordinality m(mark, ord)
      ) k
      join lateral (
        select t.name, trim_scale(a.score::numeric)::text as value, null::text as unit,
          t.is_published and t.is_score_published as readable
        from private.parent_portal_verifications v
        join public.course_test_attempts a on a.id = k.source and a.user_id = v.student_id
        join public.course_tests t on t.id = a.test_id
        where v.id = p_verification_id and a.score is not null
        union all
        select i.name, trim_scale(u.value::numeric)::text, nullif(btrim(i.unit), ''), true
        from private.parent_portal_verifications v
        join public.user_group_metrics i on i.id = k.source and i.ws_id = v.ws_id
        join public.user_indicators u on u.indicator_id = i.id and u.user_id = v.contact_id
        where v.id = p_verification_id and u.value is not null
      ) live on live.readable and (live.value = k.mark ->> 'value' or exists (
        select 1 from private.parent_portal_releases r
        where r.verification_id = p_verification_id and r.revoked_at is null
          and k.source in (r.attempt_id, r.metric_id)
          and r.source_sha256 = private.parent_portal_learning_sha256(live.name, live.value)))
      left join lateral (
        select s.comment from private.parent_portal_releases r
        join private.parent_portal_shared_comments s on s.release_id = r.id
        where r.verification_id = p_verification_id and r.revoked_at is null
          and k.source in (r.attempt_id, r.metric_id)
      ) shared on true
      where not private.parent_portal_mark_withdrawn(p_verification_id, k.source)
    ), '[]'::jsonb)) end
$$;

revoke all on function private.parent_portal_visible_records(jsonb, uuid, boolean)
  from public, anon, authenticated, service_role;
