begin;

create table private.meet_question_bank (
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  id uuid not null,
  revision uuid not null default gen_random_uuid(),
  subject text not null default '' check (char_length(subject) <= 60),
  grade text not null default '' check (char_length(grade) <= 40),
  topic text not null default '' check (char_length(topic) <= 100),
  tags text[] not null default '{}' check (cardinality(tags) <= 10 and char_length(array_to_string(tags, ',')) <= 409),
  question jsonb not null check (
    jsonb_typeof(question) = 'object'
    and question ? 'question'
    and jsonb_typeof(question -> 'question') = 'string'
    and char_length(question ->> 'question') between 1 and 240
    and octet_length(question::text) <= 8192
  ),
  primary key (ws_id, id)
);

alter table private.meet_question_bank enable row level security;
revoke all on table private.meet_question_bank from public, anon, authenticated, service_role;

-- Only the fenced RPC has table access. This policy also constrains reads
-- if an authenticated table grant is introduced.
create policy meet_question_bank_workspace on private.meet_question_bank
  for select to authenticated using (
    public.is_org_member(auth.uid(), ws_id)
    and public.has_workspace_permission(ws_id, auth.uid(), 'manage_courses')
  );

-- The trusted Meet API supplies the meeting, actor and validated question
-- inputs. Resolve the workspace inside the transaction for every operation.
create function private.operate_meet_question_bank(
  p_meeting_id uuid, p_ws_id uuid, p_actor_id uuid, p_action text, p_input jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_result jsonb;
begin
  select ws_id into v_ws_id
  from public.workspace_meetings
  where id = p_meeting_id and ws_id = p_ws_id
  for share;

  if v_ws_id is null
    or not coalesce(public.is_org_member(p_actor_id, v_ws_id), false)
    or not coalesce(public.has_workspace_permission(v_ws_id, p_actor_id, 'manage_courses'), false)
  then
    raise exception 'Question bank permission required' using errcode = '42501';
  end if;

  case p_action
    when 'list' then
      select coalesce(jsonb_agg(to_jsonb(q) order by q.id), '[]'::jsonb)
      into v_result
      from (
        select b.id, b.revision, b.subject, b.grade, b.topic, b.tags,
          b.question ->> 'question' as prompt
        from private.meet_question_bank b
        where b.ws_id = v_ws_id
          and (p_input ->> 'after' is null or b.id > (p_input ->> 'after')::uuid)
          and strpos(lower(b.question ->> 'question'), lower(coalesce(p_input ->> 'search', ''))) > 0
          and (coalesce(p_input ->> 'subject', '') = '' or lower(b.subject) = lower(p_input ->> 'subject'))
          and (coalesce(p_input ->> 'grade', '') = '' or lower(b.grade) = lower(p_input ->> 'grade'))
          and (coalesce(p_input ->> 'topic', '') = '' or lower(b.topic) = lower(p_input ->> 'topic'))
          and (coalesce(p_input ->> 'tag', '') = '' or exists (
            select 1 from unnest(b.tags) as tag where lower(tag) = lower(p_input ->> 'tag')
          ))
        order by b.id
        limit 26
      ) q;

    when 'read' then
      select coalesce(jsonb_agg(b.question order by picked.ordinality), '[]'::jsonb)
      into v_result
      from jsonb_array_elements_text(p_input -> 'ids') with ordinality picked(id, ordinality)
      join private.meet_question_bank b on b.ws_id = v_ws_id and b.id = picked.id::uuid;

    when 'save' then
      if jsonb_typeof(p_input -> 'entries') is distinct from 'array' then
        raise exception 'Invalid question count' using errcode = '22023';
      end if;
      if jsonb_array_length(p_input -> 'entries') not between 1 and 60 then
        raise exception 'Invalid question count' using errcode = '22023';
      end if;
      insert into private.meet_question_bank (ws_id, id, subject, grade, topic, tags, question)
      select v_ws_id, entry.id, entry.subject, entry.grade, entry.topic, entry.tags, entry.question
      from jsonb_to_recordset(p_input -> 'entries')
        as entry(id uuid, subject text, grade text, topic text, tags text[], question jsonb)
      on conflict (ws_id, id) do nothing;
      v_result := 'true'::jsonb;

    when 'edit' then
      update private.meet_question_bank
      set question = p_input -> 'question',
          subject = p_input ->> 'subject',
          grade = p_input ->> 'grade',
          topic = p_input ->> 'topic',
          tags = array(select jsonb_array_elements_text(p_input -> 'tags')),
          revision = gen_random_uuid()
      where ws_id = v_ws_id and id = (p_input ->> 'id')::uuid
        and revision = (p_input ->> 'revision')::uuid;
      v_result := to_jsonb(found);

    when 'delete' then
      delete from private.meet_question_bank
      where ws_id = v_ws_id and id = (p_input ->> 'id')::uuid
        and revision = (p_input ->> 'revision')::uuid;
      v_result := to_jsonb(found);

    else
      raise exception 'Invalid question bank operation' using errcode = '22023';
  end case;
  return v_result;
end;
$$;

revoke all on function private.operate_meet_question_bank(uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.operate_meet_question_bank(uuid,uuid,uuid,text,jsonb) review=meet-question-bank-service-only
grant execute on function private.operate_meet_question_bank(uuid, uuid, uuid, text, jsonb)
  to service_role;

commit;
