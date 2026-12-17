-- Inbound spam filtering for managed mailboxes.
--
-- mail_sender_spam_rules holds each mailbox's "Not spam" and "Mark as spam"
-- feedback. A rule overrides the classifier for that sender address or
-- domain. An address rule wins over a domain rule. Blocked senders
-- (mail_sender_blocks) still go to Blocked before any spam rule applies.
--
-- mail_spam_decisions records one classifier decision per inbound message:
-- scores, the deterministic rule that settled it, the model and its latency.
-- It never stores message content. Rows are written by the service role only.
-- mail_spam_classifier_usage counts paid model calls per UTC day, and
-- claim_mail_spam_classifier_call takes one while the day is under its limit.
-- user_verdict keeps the reader's own answer, which dismisses the banner and
-- measures wrong decisions.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Stop when the live function is not the reviewed one: a failed cast ends the
-- transaction, because the production guard refuses DO blocks.
select case
  when pg_catalog.md5(p.prosrc) = 'fc6fe13b8bf92bbf23e479dd7815fcc7'
    and p.prosecdef
    and p.proconfig = array['search_path=pg_catalog, pg_temp']
    and pg_catalog.pg_get_userbyid(p.proowner) = current_user
    and not pg_catalog.has_function_privilege('anon', p.oid, 'execute')
    and not pg_catalog.has_function_privilege('authenticated', p.oid, 'execute')
    and not pg_catalog.has_function_privilege('service_role', p.oid, 'execute')
  then 0
  else ('unexpected employee_retained_mailbox_content ' || pg_catalog.md5(p.prosrc))::integer
end as retained_mailbox_function_is_reviewed
from pg_catalog.pg_proc p
where p.oid =
  'private.employee_retained_mailbox_content(uuid, uuid)'::pg_catalog.regprocedure;

create table private.mail_sender_spam_rules (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null
    references private.mail_mailboxes(id) on delete cascade,
  kind text not null check (kind in ('address', 'domain')),
  value text not null,
  verdict text not null check (verdict in ('not_spam', 'spam')),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mail_sender_spam_rules_value_shape check (
    value = lower(value)
    and char_length(value) between 3 and 320
    and (
      (kind = 'address' and value ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
      or (kind = 'domain' and value ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$')
    )
  ),
  unique (mailbox_id, kind, value)
);

alter table private.mail_sender_spam_rules enable row level security;
revoke all on table private.mail_sender_spam_rules from public, anon, authenticated;
grant select, insert, update, delete on table private.mail_sender_spam_rules
  to service_role;

create table private.mail_spam_decisions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique
    references private.mail_messages(id) on delete cascade,
  mailbox_id uuid not null
    references private.mail_mailboxes(id) on delete cascade,
  -- shadow: logged only; enforce: the outcome was applied to the message.
  mode text not null check (mode in ('shadow', 'enforce')),
  -- The deterministic rule that settled the decision, or the model path.
  rule text not null check (
    rule in (
      'internal_sender',
      'known_correspondent',
      'thread_reply',
      'not_spam_rule',
      'spam_rule',
      'model',
      'model_unavailable'
    )
  ),
  -- Whether the From domain was authenticated. Only then can a reader's click
  -- on this message save a rule for its sender.
  sender_aligned boolean,
  outcome text not null check (outcome in ('inbox', 'possible_spam', 'spam')),
  applied boolean not null default false,
  phishing_warning boolean not null default false,
  model text check (model is null or char_length(model) <= 80),
  model_latency_ms integer check (model_latency_ms is null or model_latency_ms >= 0),
  spam_probability real check (spam_probability is null or spam_probability between 0 and 1),
  category text check (
    category is null
    or category in (
      'legit',
      'newsletter',
      'transactional',
      'phishing',
      'scam',
      'malware',
      'bulk_spam'
    )
  ),
  category_confidence real check (
    category_confidence is null or category_confidence between 0 and 1
  ),
  phishing_score real check (phishing_score is null or phishing_score between 0 and 1),
  policy_version text not null check (char_length(policy_version) between 1 and 40),
  -- The latest "Not spam" or "Mark as spam" click on this message, if any.
  user_verdict text check (user_verdict is null or user_verdict in ('not_spam', 'spam')),
  created_at timestamptz not null default now()
);

create index mail_spam_decisions_mailbox_created_idx
  on private.mail_spam_decisions (mailbox_id, created_at desc);
create index mail_spam_decisions_created_idx
  on private.mail_spam_decisions (created_at desc);

alter table private.mail_spam_decisions enable row level security;
revoke all on table private.mail_spam_decisions from public, anon, authenticated;
grant select, insert, update, delete on table private.mail_spam_decisions
  to service_role;

create table private.mail_spam_classifier_usage (
  day date primary key,
  calls integer not null check (calls >= 0)
);

alter table private.mail_spam_classifier_usage enable row level security;
revoke all on table private.mail_spam_classifier_usage from public, anon, authenticated;
grant select, insert, update, delete on table private.mail_spam_classifier_usage
  to service_role;

-- The row lock taken by the upsert serializes concurrent claims, so the count
-- never passes the limit.
create function private.claim_mail_spam_classifier_call(p_daily_limit integer)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  if p_daily_limit is null or p_daily_limit < 1 then
    return false;
  end if;
  insert into private.mail_spam_classifier_usage as usage (day, calls)
  values ((now() at time zone 'utc')::date, 1)
  on conflict (day) do update set calls = usage.calls + 1
  where usage.calls < p_daily_limit;
  return found;
end;
$$;

revoke all on function private.claim_mail_spam_classifier_call(integer)
  from public, anon, authenticated;
grant execute on function private.claim_mail_spam_classifier_call(integer)
  to service_role;

-- Register the new foreign keys in the closed catalog that retained mailbox
-- adoption checks. A mailbox with spam rules or decisions is refused, like one
-- with sender blocks.
CREATE OR REPLACE FUNCTION private.employee_retained_mailbox_content(p_mailbox uuid, p_target uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
declare
  inventory text[];
  hashes jsonb;
begin
  select array_agg(n.nspname||'.'||r.relname||'.'||a.attname order by n.nspname collate "C",r.relname collate "C",a.attname collate "C")
    into inventory
    from pg_catalog.pg_constraint c join pg_catalog.pg_class r on r.oid=c.conrelid
    join pg_catalog.pg_namespace n on n.oid=r.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.contype='f' and c.confrelid='private.mail_mailboxes'::regclass;
  if inventory is distinct from array[
    'private.employee_mailbox_adoptions.mailbox_id',
    'private.infrastructure_employees.mailbox_id',
    'private.mail_ai_conversations.mailbox_id',
    'private.mail_ai_tool_executions.mailbox_id',
    'private.mail_auto_draft_jobs.mailbox_id',
    'private.mail_domains.catch_all_mailbox_id',
    'private.mail_events.mailbox_id',
    'private.mail_folders.mailbox_id',
    'private.mail_labels.mailbox_id',
    'private.mail_mailbox_members.mailbox_id',
    'private.mail_mcp_credential_mailboxes.mailbox_id',
    'private.mail_message_user_state.mailbox_id',
    'private.mail_messages.mailbox_id',
    'private.mail_outbound_jobs.mailbox_id',
    'private.mail_sender_blocks.mailbox_id',
    'private.mail_sender_spam_rules.mailbox_id',
    'private.mail_spam_decisions.mailbox_id',
    'private.mail_stored_objects.mailbox_id',
    'private.mail_thread_user_state.mailbox_id',
    'private.mail_threads.mailbox_id']::text[]
    or exists(select 1 from pg_catalog.pg_constraint where contype='f'
      and confrelid='private.mail_mailboxes'::regclass
      and (cardinality(conkey)<>1 or confkey<>array[(select attnum from pg_catalog.pg_attribute
        where attrelid='private.mail_mailboxes'::regclass and attname='id')]::smallint[])) then
    raise exception using errcode='23514',message='Retained mailbox catalog unavailable';
  end if;
  if (select count(*) from pg_catalog.pg_constraint where contype='f' and confrelid in(
    'private.mail_messages'::regclass,'private.mail_threads'::regclass,'private.mail_labels'::regclass,
    'private.mail_stored_objects'::regclass,'private.mail_raw_messages'::regclass))<>20
    or exists(select 1 from pg_catalog.pg_constraint c
    join pg_catalog.pg_class r on r.oid=c.conrelid
    join pg_catalog.pg_namespace n on n.oid=r.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.contype='f' and c.confrelid in('private.mail_messages'::regclass,'private.mail_threads'::regclass,
      'private.mail_labels'::regclass,'private.mail_stored_objects'::regclass,'private.mail_raw_messages'::regclass)
    and (cardinality(c.conkey)<>1 or cardinality(c.confkey)<>1
      or (select attname from pg_catalog.pg_attribute where attrelid=c.confrelid and attnum=c.confkey[1])<>'id'
      or n.nspname<>'private' or
      r.relname||'.'||a.attname||'>'||c.confrelid::regclass::text <> all(array[
        'mail_messages.thread_id>private.mail_threads',
        'mail_messages.raw_message_id>private.mail_raw_messages',
        'mail_recipients.message_id>private.mail_messages',
        'mail_attachments.message_id>private.mail_messages',
        'mail_attachments.raw_message_id>private.mail_raw_messages',
        'mail_message_labels.message_id>private.mail_messages',
        'mail_message_labels.label_id>private.mail_labels',
        'mail_message_user_state.message_id>private.mail_messages',
        'mail_events.message_id>private.mail_messages',
        'mail_outbound_jobs.message_id>private.mail_messages',
        'mail_stored_objects.message_id>private.mail_messages',
        'mail_raw_messages.stored_object_id>private.mail_stored_objects',
        'mail_inbound_jobs.stored_object_id>private.mail_stored_objects',
        'mail_attachments.stored_object_id>private.mail_stored_objects',
        'mail_message_folders.message_id>private.mail_messages',
        'mail_auto_draft_jobs.message_id>private.mail_messages',
        'mail_auto_draft_jobs.draft_message_id>private.mail_messages',
        'mail_thread_user_state.thread_id>private.mail_threads',
        'mail_notification_receipts.message_id>private.mail_messages',
        'mail_spam_decisions.message_id>private.mail_messages']::text[]))) then
    raise exception using errcode='23514',message='Retained mailbox graph catalog unavailable';
  end if;
  if exists(select 1 from private.infrastructure_employees where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_ai_conversations where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_ai_tool_executions where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_auto_draft_jobs where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_domains where catch_all_mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_events where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_folders where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_mcp_credential_mailboxes where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_message_user_state where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_outbound_jobs where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_sender_blocks where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_sender_spam_rules where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_spam_decisions where mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_thread_user_state where mailbox_id=p_mailbox) then
    raise exception using errcode='23514',message='Retained mailbox foreign access or dependency';
  end if;
  if exists(select 1 from private.mail_messages where mailbox_id=p_mailbox and created_by is not null and created_by<>p_target)
    or exists(select 1 from private.mail_labels where mailbox_id=p_mailbox and created_by is not null and created_by<>p_target)
    or exists(select 1 from private.mail_messages m join private.mail_threads t on t.id=m.thread_id
      where (m.mailbox_id=p_mailbox or t.mailbox_id=p_mailbox) and m.mailbox_id<>t.mailbox_id)
    or exists(select 1 from private.mail_message_labels ml join private.mail_messages m on m.id=ml.message_id
      join private.mail_labels l on l.id=ml.label_id
      where (m.mailbox_id=p_mailbox or l.mailbox_id=p_mailbox) and m.mailbox_id<>l.mailbox_id)
    or exists(select 1 from private.mail_stored_objects o left join private.mail_messages m on m.id=o.message_id
      where (o.mailbox_id=p_mailbox or m.mailbox_id=p_mailbox)
      and (o.mailbox_id is distinct from m.mailbox_id or m.id is null or o.deleted_at is not null))
    or exists(select 1 from private.mail_messages m join private.mail_messages other on other.raw_message_id=m.raw_message_id
      where m.mailbox_id=p_mailbox and other.mailbox_id<>p_mailbox)
    or exists(select 1 from private.mail_attachments a join private.mail_messages m on m.id=a.message_id
      left join private.mail_stored_objects o on o.id=a.stored_object_id
      left join private.mail_raw_messages r on r.id=a.raw_message_id
      left join private.mail_stored_objects ro on ro.id=r.stored_object_id
      where (m.mailbox_id=p_mailbox or o.mailbox_id=p_mailbox or ro.mailbox_id=p_mailbox
        or r.id in(select raw_message_id from private.mail_messages where mailbox_id=p_mailbox))
      and (m.mailbox_id<>p_mailbox or (o.id is not null and o.mailbox_id is distinct from m.mailbox_id)
        or (ro.id is not null and ro.mailbox_id is distinct from m.mailbox_id)
        or (a.raw_message_id is not null and a.raw_message_id is distinct from m.raw_message_id)))
    or exists(select 1 from private.mail_raw_messages r join private.mail_stored_objects o on o.id=r.stored_object_id
      left join private.mail_messages m on m.raw_message_id=r.id
      where (o.mailbox_id=p_mailbox or m.mailbox_id=p_mailbox)
      and (o.mailbox_id is distinct from m.mailbox_id or m.id is null))
    or exists(select 1 from private.mail_inbound_jobs j join private.mail_stored_objects o on o.id=j.stored_object_id
      where o.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_message_user_state s join private.mail_messages m on m.id=s.message_id
      where s.mailbox_id=p_mailbox or m.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_thread_user_state s join private.mail_threads t on t.id=s.thread_id
      where s.mailbox_id=p_mailbox or t.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_events e join private.mail_messages m on m.id=e.message_id
      where m.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_notification_receipts r join private.mail_messages m on m.id=r.message_id
      where m.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_spam_decisions d join private.mail_messages m on m.id=d.message_id
      where m.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_message_folders f join private.mail_messages m on m.id=f.message_id
      where m.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_outbound_jobs j join private.mail_messages m on m.id=j.message_id
      where m.mailbox_id=p_mailbox)
    or exists(select 1 from private.mail_auto_draft_jobs j join private.mail_messages m
      on m.id=j.message_id or m.id=j.draft_message_id where m.mailbox_id=p_mailbox) then
    raise exception using errcode='23514',message='Retained mailbox graph unavailable';
  end if;
  -- Hash complete retained rows, including object references and nullable legacy
  -- envelope fields. Never return payloads, storage keys or historical headers.
  with mailbox_rows(relation_name, payload) as (
    select 'mail_messages', to_jsonb(m)::text
    from private.mail_messages m where m.mailbox_id=p_mailbox
    union all
    select 'mail_threads', to_jsonb(t)::text
    from private.mail_threads t where t.mailbox_id=p_mailbox
    union all
    select 'mail_labels', to_jsonb(l)::text
    from private.mail_labels l where l.mailbox_id=p_mailbox
    union all
    select 'mail_stored_objects', to_jsonb(o)::text
    from private.mail_stored_objects o where o.mailbox_id=p_mailbox
  ), row_hashes as (
    select relation_name, encode(extensions.digest(payload,'sha256'),'hex') as hash
    from mailbox_rows
  ), relation_hashes as (
    select
      allowed.relation_name,
      encode(extensions.digest(
        coalesce(string_agg(row_hashes.hash,'' order by row_hashes.hash),''),
        'sha256'
      ),'hex') as hash
    from (values
      ('mail_messages'), ('mail_threads'), ('mail_labels'), ('mail_stored_objects')
    ) as allowed(relation_name)
    left join row_hashes using (relation_name)
    group by allowed.relation_name
  )
  select jsonb_object_agg(relation_name, hash) into hashes from relation_hashes;
  select hashes||jsonb_build_object('indirect',encode(extensions.digest(coalesce(string_agg(h,'' order by h),''),'sha256'),'hex'))
    into hashes from (
      select encode(extensions.digest(to_jsonb(r)::text,'sha256'),'hex') h from private.mail_raw_messages r
        where id in(select raw_message_id from private.mail_messages where mailbox_id=p_mailbox)
      union all select encode(extensions.digest(to_jsonb(a)::text,'sha256'),'hex') from private.mail_attachments a
        where message_id in(select id from private.mail_messages where mailbox_id=p_mailbox)
      union all select encode(extensions.digest(to_jsonb(r)::text,'sha256'),'hex') from private.mail_recipients r
        where message_id in(select id from private.mail_messages where mailbox_id=p_mailbox)
      union all select encode(extensions.digest(to_jsonb(l)::text,'sha256'),'hex') from private.mail_message_labels l
        where message_id in(select id from private.mail_messages where mailbox_id=p_mailbox)
    ) q;
  return encode(extensions.digest(hashes::text,'sha256'),'hex');
end;
$$;

REVOKE ALL ON FUNCTION private.employee_retained_mailbox_content(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

COMMIT;
