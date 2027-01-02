-- Homework families hand in through the parent app.
--
-- What each question asks for and the deadline live in
-- `user_group_posts.homework_details_content`, beside the formatted text:
--   "hand_in": { homework item ID: { "image": { "min": 1, "max": 3 }, ... } },
--   "deadline": timestamp
-- A family can hand in while it can read the class day in the app.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- One child's work for one class post. No foreign keys: handed in work is kept
-- for good, also after a class or a student is removed.
create table private.homework_submissions (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null,
  post_id uuid not null,
  contact_id uuid not null,
  -- Counts every save, so two phones never overwrite each other unseen.
  version integer not null default 0,
  -- { homework item ID: { "files": [file IDs], "text": text } }
  draft_content jsonb check (jsonb_typeof(draft_content) = 'object'),
  answers_content jsonb check (jsonb_typeof(answers_content) = 'object'),
  submitted_at timestamptz,
  submitted_by uuid,
  updated_at timestamptz not null default statement_timestamp(),
  unique (post_id, contact_id),
  constraint homework_submissions_complete
    check ((answers_content is null) = (submitted_at is null)
      and (submitted_at is null) = (submitted_by is null)),
  constraint homework_submissions_size
    check (octet_length(draft_content::text) <= 262144
      and octet_length(answers_content::text) <= 262144)
);

create table private.homework_submission_files (
  id uuid primary key,
  ws_id uuid not null,
  post_id uuid not null,
  contact_id uuid not null,
  item_id uuid not null,
  kind text not null check (kind in ('image', 'video', 'audio', 'pdf')),
  path text not null unique,
  mime text not null,
  size_bytes bigint not null,
  -- The length the phone measured.
  seconds integer check (seconds between 0 and 3600),
  uploaded_by uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  -- Set once the stored file was checked. Only then can an answer name it.
  ready_at timestamptz,
  -- Set when it is handed in, and kept while an answer or a returned attempt
  -- names it.
  used_at timestamptz,
  -- Set when an unused file is about to be deleted. No answer can take it.
  removing_at timestamptz,
  constraint homework_submission_files_keeps_used
    check (used_at is null or removing_at is null),
  constraint homework_submission_files_file check (case kind
    when 'image' then size_bytes between 1 and 10485760
      and mime in ('image/jpeg', 'image/png')
    when 'video' then size_bytes between 1 and 104857600
      and mime in ('video/mp4', 'video/quicktime')
    when 'audio' then size_bytes between 1 and 20971520 and mime = 'audio/mp4'
    else size_bytes between 1 and 20971520 and mime = 'application/pdf' end)
);
create index homework_submission_files_owner
  on private.homework_submission_files (post_id, contact_id);
create index homework_submission_files_unused
  on private.homework_submission_files (contact_id, created_at) where used_at is null;

alter table private.homework_submissions enable row level security;
alter table private.homework_submission_files enable row level security;
revoke all on table private.homework_submissions, private.homework_submission_files
  from public, anon, authenticated, service_role;
-- Work is only written by the function below.
grant select on table private.homework_submissions to service_role;
grant select, insert, update, delete on table private.homework_submission_files to service_role;

-- tuturuuu: no-grant (internal)
create function private.homework_has_hand_in(p_details jsonb)
returns boolean language sql immutable set search_path to 'pg_catalog', 'pg_temp'
as $$ select coalesce(jsonb_typeof(p_details -> 'hand_in') = 'object'
  and p_details -> 'hand_in' <> '{}'::jsonb, false) $$;

-- A post, and a question of it, stays while there is handed in work for it. A
-- class that is deleted as a whole takes its posts along.
-- tuturuuu: no-grant (internal)
create function private.keep_handed_in_homework()
returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'pg_temp'
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select from private.homework_submissions s
        where s.post_id = old.id and s.submitted_at is not null)
      and exists (select from public.workspace_user_groups g where g.id = old.group_id) then
      raise exception 'homework_handed_in' using errcode = 'PT409';
    end if;
    return old;
  end if;
  if exists (
    select from private.homework_submissions s
    cross join lateral jsonb_object_keys(s.answers_content) answered(id)
    where s.post_id = old.id and s.submitted_at is not null
      and old.homework_content @> jsonb_build_array(jsonb_build_object('id', answered.id))
      and not coalesce(new.homework_content
        @> jsonb_build_array(jsonb_build_object('id', answered.id)), false)
  ) then
    raise exception 'homework_handed_in' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger keep_handed_in_homework_update
  before update of homework_content on private.user_group_posts
  for each row when (old.homework_content is distinct from new.homework_content)
  execute function private.keep_handed_in_homework();
create trigger keep_handed_in_homework_delete
  before delete on private.user_group_posts
  for each row execute function private.keep_handed_in_homework();

-- The lesson a parent reads. Homework to hand in is not reported as undone
-- before every question was checked.
-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_daily(p_post_id uuid, p_contact_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog', 'pg_temp'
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
    'homeworkCompleted', case when private.homework_has_hand_in(p.homework_details_content)
        and exists (select from jsonb_array_elements(p.homework_content) i(item)
          where not k.homework_results ? (i.item ->> 'id'))
      then null else k.is_completed end)
  from private.user_group_posts p
  join private.user_group_post_checks k on k.post_id = p.id and k.user_id = p_contact_id
  join public.workspace_user_groups g on g.id = p.group_id
  join public.workspaces w on w.id = g.ws_id
  where p.id = p_post_id
    and coalesce(private.parent_portal_daily_block(p.post_approval_status, k.approval_status),
      'too_old') = 'too_old';
$$;

-- The class days a parent can read now, one or all, with what they belong to.
-- tuturuuu: no-grant (internal)
create function private.partner_parent_class_days(
  p_partner text, p_parent_id uuid, p_child_id uuid, p_release_id uuid default null)
returns table (release_id uuid, ws_id uuid, post_id uuid, contact_id uuid)
language sql stable security definer set search_path to 'pg_catalog', 'pg_temp'
as $$
  select r.id, v.ws_id, r.post_id, v.contact_id
  from jsonb_path_query(private.read_partner_parent_daily(p_partner, p_parent_id, p_child_id),
    '$.daily[*]') day(shown)
  join private.parent_portal_releases r on r.id = (day.shown ->> 'id')::uuid
  join private.parent_portal_verifications v on v.id = r.verification_id
  where v.id = p_child_id and v.parent_id = p_parent_id and v.partner = p_partner
    and (p_release_id is null or r.id = p_release_id)
$$;

-- What the list of class days shows about them, for days with more than plain
-- text.
create function private.read_partner_parent_hand_ins(
  p_partner text, p_parent_id uuid, p_child_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog', 'pg_temp'
set "TimeZone" to 'UTC'
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.release_id,
    'handIn', private.homework_has_hand_in(p.homework_details_content),
    'deadline', p.homework_details_content -> 'deadline',
    'submittedAt', s.submitted_at)), '[]'::jsonb)
  from private.partner_parent_class_days(p_partner, p_parent_id, p_child_id) d
  join private.user_group_posts p on p.id = d.post_id
  left join private.homework_submissions s
    on s.post_id = d.post_id and s.contact_id = d.contact_id
  where p.formatted_content is not null or p.homework_details_content is not null
$$;

-- One class day in full, with the child's own work. Null when this parent
-- cannot read it.
create function private.read_partner_parent_class_day(
  p_partner text, p_parent_id uuid, p_child_id uuid, p_release_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog', 'pg_temp'
set "TimeZone" to 'UTC'
as $$
  select jsonb_build_object('wsId', d.ws_id, 'postId', d.post_id, 'contactId', d.contact_id,
    'content', p.content, 'formatted_content', p.formatted_content,
    'homework_content', p.homework_content,
    'homework_details_content', p.homework_details_content,
    'version', coalesce(s.version, 0), 'draft', s.draft_content, 'answers', s.answers_content,
    'submittedAt', s.submitted_at,
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'itemId', f.item_id,
        'kind', f.kind, 'path', f.path, 'mime', f.mime, 'seconds', f.seconds) order by f.created_at, f.id)
      from private.homework_submission_files f
      where f.post_id = d.post_id and f.contact_id = d.contact_id
        and f.ready_at is not null and f.removing_at is null), '[]'::jsonb))
  from private.partner_parent_class_days(p_partner, p_parent_id, p_child_id, p_release_id) d
  join private.user_group_posts p on p.id = d.post_id
  left join private.homework_submissions s
    on s.post_id = d.post_id and s.contact_id = d.contact_id
  where p_release_id is not null
$$;

-- Keeps a draft or hands the work in. The website checks the answers against
-- what the questions ask for; this keeps them inside one child's own files.
create function private.save_partner_parent_homework(
  p_partner text, p_parent_id uuid, p_child_id uuid, p_release_id uuid,
  p_version integer, p_answers jsonb, p_submit boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'pg_catalog', 'pg_temp'
set "TimeZone" to 'UTC'
as $$
declare
  day record;
  post private.user_group_posts%rowtype;
  work private.homework_submissions%rowtype;
  named uuid[];
  held integer;
begin
  if p_version is null or p_submit is null
    or jsonb_typeof(p_answers) is distinct from 'object' then
    raise exception 'homework_invalid' using errcode = '22023';
  end if;
  select * into day from private.partner_parent_class_days(
    p_partner, p_parent_id, p_child_id, p_release_id);
  if p_release_id is null or not found then return '{"status":"missing"}'; end if;
  -- Holds off an edit that would remove a question being answered.
  select * into post from private.user_group_posts p where p.id = day.post_id for share;
  if not found or not private.homework_has_hand_in(post.homework_details_content)
    or exists (select from jsonb_object_keys(p_answers) answered(id)
      where not coalesce(post.homework_details_content -> 'hand_in' ? answered.id, false)
        or not coalesce(post.homework_content
          @> jsonb_build_array(jsonb_build_object('id', answered.id)), false)) then
    return '{"status":"changed"}';
  end if;

  insert into private.homework_submissions (ws_id, post_id, contact_id)
  values (day.ws_id, day.post_id, day.contact_id) on conflict (post_id, contact_id) do nothing;
  select * into work from private.homework_submissions s
  where s.post_id = day.post_id and s.contact_id = day.contact_id for update;
  if work.version <> p_version then return '{"status":"changed"}'; end if;

  select coalesce(array_agg((file #>> '{}')::uuid), '{}') into named
  from jsonb_each(p_answers) answer, jsonb_array_elements(answer.value -> 'files') file;
  perform 1 from private.homework_submission_files f where f.id = any(named)
  order by f.id for update;
  select count(*) into held from private.homework_submission_files f
  where f.id = any(named) and f.post_id = day.post_id and f.contact_id = day.contact_id
    and f.ready_at is not null and f.removing_at is null
    and p_answers -> f.item_id::text -> 'files' ? f.id::text;
  -- A file named twice, or by another question, is also refused here.
  if held <> cardinality(named) then return '{"status":"files"}'; end if;

  if p_submit then
    update private.homework_submission_files set used_at = coalesce(used_at, statement_timestamp())
    where id = any(named);
    update private.homework_submissions set version = version + 1, draft_content = null,
      answers_content = p_answers, submitted_at = statement_timestamp(), submitted_by = p_parent_id,
      updated_at = statement_timestamp()
    where id = work.id returning * into work;
  else
    update private.homework_submissions set version = version + 1, draft_content = p_answers,
      updated_at = statement_timestamp()
    where id = work.id returning * into work;
  end if;
  return jsonb_build_object('status', 'saved', 'version', work.version,
    'submittedAt', work.submitted_at);
end;
$$;

-- Files of one child that no answer or draft names, old enough to be given up.
create function private.claim_unused_homework_files(p_contact_id uuid)
returns table (id uuid, ws_id uuid, path text)
language sql volatile security definer set search_path to 'pg_catalog', 'pg_temp'
as $$
  update private.homework_submission_files f set removing_at = statement_timestamp()
  where f.id in (
    select x.id from private.homework_submission_files x
    where x.contact_id = p_contact_id and x.used_at is null
      and x.created_at < statement_timestamp() - interval '2 days'
      and not exists (select from private.homework_submissions s
        where s.post_id = x.post_id and s.contact_id = x.contact_id
          and s.draft_content -> x.item_id::text -> 'files' ? x.id::text)
    order by x.created_at limit 20 for update skip locked)
  returning f.id, f.ws_id, f.path
$$;

revoke all on function private.homework_has_hand_in(jsonb),
  private.keep_handed_in_homework(),
  private.partner_parent_class_days(text, uuid, uuid, uuid),
  private.read_partner_parent_hand_ins(text, uuid, uuid),
  private.read_partner_parent_class_day(text, uuid, uuid, uuid),
  private.save_partner_parent_homework(text, uuid, uuid, uuid, integer, jsonb, boolean),
  private.claim_unused_homework_files(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.read_partner_parent_hand_ins(text, uuid, uuid),
  private.read_partner_parent_class_day(text, uuid, uuid, uuid),
  private.save_partner_parent_homework(text, uuid, uuid, uuid, integer, jsonb, boolean),
  private.claim_unused_homework_files(uuid)
  to service_role;
revoke all on function private.parent_portal_daily(uuid, uuid)
  from public, anon, authenticated, service_role;

commit;
