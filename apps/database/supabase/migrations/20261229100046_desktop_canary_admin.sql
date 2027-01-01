-- Install after desktop_canary_access. Keep the old RPC signatures available
-- during the rollout. All callers take account and permission locks first,
-- then the single policy row, then individual invitations and exceptions.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Match the order of Auth changes and their invitation cascades.
lock table auth.users in share row exclusive mode;

-- Only denials use this key. Grants and invitation ownership use exact addresses.
-- tuturuuu: no-grant (internal)
create function private.canary_denial_key(mail text)
returns text language sql immutable strict set search_path = pg_catalog, pg_temp as $$
  select regexp_replace(lower(mail),'^([^+@]+)[+][^@]*@tuturuuu[.]com$', E'\\1@tuturuuu.com')
$$;
revoke all on function private.canary_denial_key(text) from public, anon, authenticated, service_role;

create table private.canary_policy (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0,
  enabled boolean not null default false,
  changed_at timestamptz,
  changed_by uuid
);
insert into private.canary_policy default values;

create table private.canary_rules (
  id uuid primary key,
  email text unique not null check (email = lower(btrim(email)) and length(email) <= 320
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  rule text not null check (rule = 'blocked' or
    (rule = 'allowed' and email ~ '^[^@[:space:]]+@tuturuuu[.]com$' and subject is not null)),
  subject uuid,
  redacted boolean not null default false,
  since timestamptz not null,
  actor uuid
);
-- No legacy block may commit between the snapshot and trigger installation.
-- Acquire the tables in the order used by the existing cleanup function.
lock table private.canary_invitations, private.canary_blocks in share row exclusive mode;
-- Keep one list of open blocks for both generations of clients.
alter table private.canary_blocks drop constraint canary_blocks_email_check,
  add constraint canary_blocks_email_check check (
    email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+$');
insert into private.canary_rules (id, email, rule, since, subject)
select b.id, b.email, 'blocked', b.blocked_at, (select id from auth.users
  where email = b.email and is_sso_user=false and email_confirmed_at is not null and deleted_at is null limit 1)
from private.canary_blocks b where b.lifted_at is null;
-- An address can be reused while its original account still exists.
create table private.canary_links (
  rule_id uuid references private.canary_rules(id) on delete cascade,
  account uuid not null,
  primary key(account,rule_id)
);
alter table private.canary_links enable row level security;
revoke all on private.canary_links from public, anon, authenticated, service_role;
create index canary_links_rule on private.canary_links(rule_id);
create index canary_block_key on private.canary_rules(private.canary_denial_key(email)) where rule='blocked';
create index canary_rules_subject on private.canary_rules (subject);
create index canary_rules_actor on private.canary_rules (actor);
create index canary_lifted_address on private.canary_blocks (email) where lifted_at is not null;
create index canary_invitation_address on private.canary_invitations (email);

create table private.canary_events (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default clock_timestamp(),
  actor uuid,
  action text not null check (action in ('team','except','unexcept','invite','accept','end','forget')),
  entry uuid,
  subject uuid,
  about text,
  prior text,
  result text
);
create index canary_events_page on private.canary_events (at, id);
create index canary_events_entry on private.canary_events (entry);
create index canary_events_subject on private.canary_events (subject);
create index canary_events_actor on private.canary_events (actor);
create index canary_events_about on private.canary_events (about);

-- A receipt is short lived. The non-identifying used ID remains retired.
create table private.canary_receipts (
  id uuid primary key,
  actor uuid not null,
  entry uuid,
  intent jsonb not null,
  answer jsonb not null,
  at timestamptz not null default clock_timestamp()
);
create index canary_receipts_age on private.canary_receipts (at);
create index canary_receipts_entry on private.canary_receipts (entry);
create index canary_receipts_actor on private.canary_receipts (actor);
create index canary_receipts_mail on private.canary_receipts ((intent->>'email'));
create index canary_receipts_answer on private.canary_receipts ((answer#>>'{item,email}'));

create table private.canary_installs (
  owner_id uuid not null references auth.users(id) on delete cascade,
  install_id uuid not null,
  list_key uuid unique not null default gen_random_uuid(),
  channel text not null check (channel in ('stable','nightly','canary')),
  version text not null check (length(version) <= 20 and version ~ '^[0-9]+[.][0-9]+[.][0-9]+$'),
  build bigint not null check (build between 1 and 9007199254740991),
  reported_at timestamptz not null,
  primary key (owner_id, install_id)
);
create index canary_installs_age on private.canary_installs (reported_at);
create table private.canary_report_limits (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  day date not null,
  reports int not null check (reports between 1 and 24)
);

-- Two UTC days cover delayed packets. A full bucket pauses all reports
-- for its owner instead of evicting a withdrawal or refusing a deletion.
create table private.canary_withdrawals (
  owner_id uuid references auth.users(id) on delete cascade,
  day date not null,
  ids uuid[] not null check (cardinality(ids) between 1 and 48),
  primary key(owner_id,day)
);
create index canary_withdrawals_day on private.canary_withdrawals(day);
create index canary_report_limits_day on private.canary_report_limits(day);
alter table private.canary_withdrawals enable row level security;
alter table private.canary_policy enable row level security;
alter table private.canary_rules enable row level security;
alter table private.canary_events enable row level security;
alter table private.canary_receipts enable row level security;
alter table private.canary_installs enable row level security;
alter table private.canary_report_limits enable row level security;
revoke all on private.canary_policy, private.canary_rules, private.canary_events,
  private.canary_receipts, private.canary_installs, private.canary_report_limits,
  private.canary_withdrawals
from public, anon, authenticated, service_role;

-- Match the provider's verified staff session, including linked Azure identities.
-- tuturuuu: no-grant (internal)
create function private.canary_staff(p_user uuid, p_tenant text)
returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from auth.users u where u.id = p_user
      and private.canary_address(u.id) is not null
      and u.email ~ '^[^@[:space:]]+@tuturuuu[.]com$'
      and lower(u.email) !~ '^qa[+][a-z0-9]{8}-[0-9]{1,3}@tuturuuu[.]com$'
      and (u.raw_app_meta_data->'qa_test') is distinct from 'true'::jsonb
      and exists (select from auth.identities where user_id = u.id)
      and not exists (
        select from auth.identities i
        cross join lateral (select coalesce(
          substring(i.identity_data->>'iss' from '^https://login[.]microsoftonline[.]com/([^/]+)/v2[.]0$'),
          substring(i.identity_data->>'iss' from '^https://sts[.]windows[.]net/([^/]+)/$')
        ) as issuer) a
        where i.user_id = u.id and i.provider = 'azure' and (
          nullif(p_tenant,'') is null
          or jsonb_typeof(i.identity_data->'tid') not in ('string','null')
          or coalesce(i.identity_data->>'tid', a.issuer) is distinct from p_tenant
          or (i.identity_data ? 'iss' and a.issuer is distinct from p_tenant)
        )
      )
  )
$$;

-- Linked accounts extend denials to their current team mailbox.
-- tuturuuu: no-grant (internal)
create function private.canary_blocking(p_user uuid,p_mail text)
returns jsonb language sql stable set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('id',b.id,'email',b.email)
  from private.canary_rules b where b.rule = 'blocked' and (
    private.canary_denial_key(b.email) = private.canary_denial_key(p_mail)
    or b.subject = p_user or exists (select from private.canary_links
      where account=p_user and rule_id=b.id)
    or (p_mail ~ '^[^@[:space:]]+@tuturuuu[.]com$' and exists (
      select from (select b.subject as account union all
        select account from private.canary_links where rule_id=b.id) tied
      join auth.users u on u.id=tied.account
      where u.email_confirmed_at is not null and u.deleted_at is null
        and private.canary_denial_key(u.email)=private.canary_denial_key(p_mail))))
  order by (b.email=p_mail) desc,b.since,b.id limit 1
$$;
revoke all on function private.canary_blocking(uuid,text) from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.canary_decision(p_user uuid, p_tenant text)
returns table (access text, block jsonb) language sql stable set search_path = pg_catalog, pg_temp as $$
  with account as materialized (
    select email, case when email is not null then private.canary_blocking(p_user,email) end as block
    from (select private.canary_address(p_user) email) address
  )
  select case
    when a.email is null then 'none'
    when a.block is not null then 'blocked'
    when a.email ~ '^[^@[:space:]]+@tuturuuu[.]com$' then case
      when not private.canary_staff(p_user,p_tenant) then 'none'
      when r.rule = 'allowed' and r.subject = p_user then 'allowed'
      when p.enabled then 'team' else 'none' end
    when exists (select from private.canary_invitations i
      where i.user_id = p_user and i.email = a.email and i.accepted_at is not null
        and i.ended_at is null and i.open_until > clock_timestamp()) then 'invited'
    else 'none' end, a.block
  from account a
  cross join private.canary_policy p left join private.canary_rules r on r.email = a.email
$$;

create function private.canary_access_v2(p_user_id uuid, p_tenant text)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select access in ('team','allowed','invited') from private.canary_decision(p_user_id,p_tenant)
$$;

-- Older servers cannot establish an Azure tenant. Refuse those accounts.
alter function private.canary_access(uuid) rename to canary_original_access;
revoke all on function private.canary_original_access(uuid) from service_role;
create function private.canary_access(p_user_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select private.canary_access_v2(p_user_id,null)
$$;

-- The legacy routines obtain this lock before their per-address locks.
alter function private.canary_require_manager(uuid) rename to canary_original_manager;
-- tuturuuu: no-grant (internal)
create function private.canary_require_manager(p_actor uuid)
returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  perform 1 from auth.users where id = p_actor for share;
  perform private.canary_original_manager(p_actor);
  if private.canary_address(p_actor) is null then
    raise exception 'CANARY_NOT_ALLOWED' using errcode='42501';
  end if;
  perform 1 from private.canary_policy for update;
  perform set_config('canary.manager',p_actor::text,true);
end $$;

-- tuturuuu: no-grant (internal)
create function private.canary_log(p_actor uuid, p_action text, p_id uuid,
  p_about text, p_from text, p_to text, p_subject uuid default null)
returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  update private.canary_policy set revision = revision + 1;
  insert into private.canary_events(actor,action,entry,about,prior,result,subject)
  values (p_actor,p_action,p_id,p_about,p_from,p_to,coalesce(p_subject,
    (select id from auth.users where is_sso_user=false and email = p_about
      and email_confirmed_at is not null and deleted_at is null limit 1)));
end $$;

-- All paths that remove an invitation also redact its audit and retry copies.
-- tuturuuu: no-grant (internal)
create function private.canary_redact(p_id uuid, p_mail text)
returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  delete from private.canary_blocks where email=p_mail and lifted_at is not null;
  update private.canary_events set about = null, subject = null,
    actor = case when action <> 'accept' then actor end
    where entry = p_id or about = p_mail;
  delete from private.canary_receipts where entry = p_id
    or intent->>'email' = p_mail or answer#>>'{item,email}' = p_mail;
end $$;

-- Record only actual changes. Automatic expiry is not a second admin action.
-- tuturuuu: no-grant (internal)
create function private.canary_track()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
declare
  a uuid := nullif(current_setting('canary.manager',true),'')::uuid;
  until_day text;
  prior_rule text;
  erased boolean;
  target uuid;
begin
  -- Deletion takes this address lock before checking for any footprint.
  -- Never wait for it under the policy lock. A racing writer can retry.
  if (tg_op = 'INSERT' or (tg_table_name = 'canary_blocks' and tg_op = 'UPDATE'))
    and not pg_try_advisory_xact_lock(
      hashtextextended('canary-account:' || private.canary_denial_key(new.email),0)) then
    raise exception 'CANARY_CHANGED' using errcode='PT409';
  end if;
  if tg_table_name = 'canary_blocks' then
    if new.lifted_at is null then
      select id into target from auth.users where is_sso_user=false and email = new.email
        and email_confirmed_at is not null and deleted_at is null limit 1;
      delete from private.canary_rules where email = new.email returning rule into prior_rule;
      insert into private.canary_rules(id,email,rule,since,actor,subject)
        values(new.id,new.email,'blocked',new.blocked_at,a,target);
      perform private.canary_log(a,'except',new.id,new.email,prior_rule,'blocked',target);
    else
      delete from private.canary_rules where id = new.id returning redacted into erased;
      if found then perform private.canary_log(a,'unexcept',new.id,
        case when not erased then new.email end,'blocked',null); end if;
    end if;
  elsif tg_op = 'INSERT' then
    perform private.canary_log(a,'invite',new.id,new.email,null,new.ends_at::date::text);
  elsif tg_op = 'DELETE' then
    perform private.canary_redact(old.id,case when current_setting('canary.disposal',true)
      is distinct from 'on' then old.email end);
    if current_setting('canary.disposal',true) is distinct from 'on' then
      perform private.canary_log(a,'forget',old.id,null,old.ends_at::date::text,null);
    end if;
  else
    until_day := new.ends_at::date::text;
    if old.accepted_at is null and new.accepted_at is not null then
      update private.canary_events set subject = new.user_id where entry = new.id;
      perform private.canary_log(new.user_id,'accept',new.id,new.email,null,until_day,new.user_id);
    elsif old.ended_at is null and new.ended_at < new.open_until then
      perform private.canary_log(a,'end',new.id,new.email,until_day,null,new.user_id);
    end if;
  end if;
  return null;
end $$;
create trigger canary_track_invitations after insert or update or delete on private.canary_invitations
  for each row execute function private.canary_track();
create trigger canary_track_blocks after insert or update on private.canary_blocks
  for each row execute function private.canary_track();

alter function private.canary_accept(uuid,uuid) rename to canary_original_accept;
revoke all on function private.canary_original_accept(uuid,uuid) from service_role;
create function private.canary_accept(p_user_id uuid,p_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform 1 from auth.users where id = p_user_id for share;
  perform 1 from private.canary_policy for update;
  return private.canary_original_accept(p_user_id,p_id);
end $$;

alter function private.canary_leave(uuid,uuid) rename to canary_original_leave;
revoke all on function private.canary_original_leave(uuid,uuid) from service_role;
create function private.canary_leave(p_user_id uuid,p_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform 1 from auth.users where id = p_user_id for share;
  perform 1 from private.canary_policy for update;
  perform set_config('canary.manager','',true);
  perform private.canary_original_leave(p_user_id,p_id);
end $$;

-- Account removal must serialize before the existing invitation FK cascades.
-- Also cover soft deletion and addresses that changed after acceptance.
-- tuturuuu: no-grant (internal)
create function private.canary_erase_account()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  mail text := case when old.email_confirmed_at is not null then lower(old.email) end;
  removed uuid;
  key_mail text := private.canary_denial_key(mail);
  changing boolean := tg_op='UPDATE' and new.deleted_at is null;
begin
  perform pg_advisory_xact_lock(hashtextextended('canary-account:' || key_mail,0));
  if changing then
    if not exists (select from private.canary_rules where rule='blocked'
        and (private.canary_denial_key(email)=key_mail or subject=old.id))
      and not exists (select from private.canary_links where account=old.id) then return new; end if;
  else
    -- Hard deletion already cascades. Keep unrelated Auth writes out of Canary DML.
    if tg_op='UPDATE' and (exists (select from private.canary_report_limits where owner_id=old.id)
      or exists (select from private.canary_installs where owner_id=old.id)
      or exists (select from private.canary_withdrawals where owner_id=old.id)) then
      delete from private.canary_installs where owner_id = old.id;
      delete from private.canary_report_limits where owner_id = old.id;
      delete from private.canary_withdrawals where owner_id = old.id;
    end if;
    if not exists (select from private.canary_invitations where user_id=old.id or email=mail)
      and not exists (select from private.canary_blocks where email=mail and lifted_at is not null)
      and not exists (select from private.canary_rules where subject=old.id or actor=old.id or email=mail)
      and not exists (select from private.canary_links where account=old.id)
      and not exists (select from private.canary_events where actor=old.id or subject=old.id or about=mail)
      and not exists (select from private.canary_receipts where actor=old.id
        or intent->>'email'=mail or answer#>>'{item,email}'=mail)
      and not exists (select from private.canary_policy where changed_by=old.id) then
      if tg_op = 'DELETE' then return old; end if;
      return new;
    end if;
  end if;
  perform 1 from private.canary_policy for update;
  perform set_config('canary.manager','',true);
  -- Keep a departed team mailbox blocked across renames and account deletion.
  if mail ~ '^[^@[:space:]]+@tuturuuu[.]com$'
    and (exists (select from private.canary_rules where rule='blocked' and subject=old.id)
      or exists (select from private.canary_links where account=old.id))
    and not exists (select from private.canary_rules where rule='blocked'
      and private.canary_denial_key(email)=key_mail) then
    removed := gen_random_uuid();
    perform private.canary_use_id(removed);
    insert into private.canary_blocks(id,email,blocked_at) values(removed,mail,clock_timestamp());
  end if;
  if changing then
    update private.canary_rules set subject=old.id where rule='blocked'
      and private.canary_denial_key(email)=key_mail and subject is null;
    insert into private.canary_links select id,old.id from private.canary_rules
      where rule='blocked' and private.canary_denial_key(email)=key_mail
        and subject<>old.id on conflict do nothing;
    return new;
  end if;
  delete from private.canary_invitations i where i.user_id = old.id
    or (i.user_id is null and (i.email = mail or exists (
      select from private.canary_events where entry = i.id and subject = old.id)));
  delete from private.canary_blocks where email=mail and lifted_at is not null;
  update private.canary_rules set redacted=true,subject=nullif(subject,old.id)
    where rule='blocked' and (subject=old.id or email=mail or id in
      (select rule_id from private.canary_links where account=old.id));
  delete from private.canary_links where account=old.id;
  for removed in delete from private.canary_rules where rule='allowed'
      and (subject = old.id or email = mail) returning id loop
    perform private.canary_log(null,'unexcept',removed,null,'allowed',null);
  end loop;
  delete from private.canary_receipts where actor = old.id or intent->>'email' = mail
    or answer#>>'{item,email}' = mail or
    entry in (select entry from private.canary_events where subject = old.id);
  update private.canary_events set actor = null where actor = old.id;
  update private.canary_events set subject = null, about = null where subject = old.id or about = mail;
  update private.canary_policy set changed_by = null where changed_by = old.id;
  update private.canary_rules set actor = null where actor = old.id;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger canary_account_email before update of email on auth.users
  for each row when (old.email_confirmed_at is not null and new.deleted_at is null
    and old.email is distinct from new.email) execute function private.canary_erase_account();
create trigger canary_account_delete before delete on auth.users
  for each row execute function private.canary_erase_account();
create trigger canary_account_disable before update of deleted_at on auth.users
  for each row when (new.deleted_at is not null and old.deleted_at is null)
  execute function private.canary_erase_account();

create function private.canary_change(p_actor uuid, p_change jsonb,
  p_valid_until timestamptz, p_tenant text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
declare
  k uuid := (p_change->>'requestId')::uuid;
  op text := p_change->>'action';
  eid uuid := (p_change->>'id')::uuid;
  mail text := p_change->>'email';
  choice text := p_change->>'rule';
  target uuid;
  receipt private.canary_receipts;
  policy private.canary_policy;
  previous private.canary_rules;
  answer jsonb := '{"ok":true}';
  item jsonb;
begin
  -- Stabilize the confirmed target before taking the policy or invitation lock.
  if op in ('invite','except') then
    select id into target from auth.users where is_sso_user=false and email = mail
      and email_confirmed_at is not null and deleted_at is null limit 1 for share;
    perform 1 from auth.users where id=p_actor for share;
    perform pg_advisory_xact_lock(hashtextextended('canary-account:' || private.canary_denial_key(mail),0));
  end if;
  perform private.canary_require_manager(p_actor);
  select * into strict policy from private.canary_policy;
  if p_valid_until is null or p_valid_until <= clock_timestamp() then
    raise exception 'CANARY_SECOND_STEP' using errcode='42501';
  end if;
  if k is null or (op <> 'team' and eid is null)
     or (op = 'team' and jsonb_typeof(p_change->'isOn') is distinct from 'boolean') then
    raise exception 'CANARY_INVALID' using errcode='22023';
  end if;
  select * into receipt from private.canary_receipts where id = k;
  if found then
    if receipt.actor = p_actor and receipt.intent = p_change then return receipt.answer; end if;
    raise exception 'CANARY_ID_USED' using errcode='23505';
  end if;
  if (p_change->>'revision')::bigint is distinct from policy.revision then
    raise exception 'CANARY_CHANGED' using errcode='PT409';
  end if;
  if op='except' and choice='allowed' then
    item := private.canary_blocking(target,mail);
    if item is not null then
      return jsonb_build_object('ok',false,'code','blocked','block',item);
    end if;
    if not private.canary_staff(target,p_tenant) then
      raise exception 'CANARY_INVALID' using errcode='22023';
    end if;
  end if;
  perform private.canary_use_id(k);
  case op
    when 'team' then
      update private.canary_policy set enabled = (p_change->>'isOn')::boolean,
        changed_by = p_actor, changed_at = clock_timestamp();
      perform private.canary_log(p_actor,op,null,null,
        case when policy.enabled then 'on' else 'off' end,
        case when (p_change->>'isOn')::boolean then 'on' else 'off' end);
    when 'except' then
      if mail is null or choice is null or choice not in ('allowed','blocked') then
        raise exception 'CANARY_INVALID' using errcode='22023';
      end if;
      select * into previous from private.canary_rules where email = mail;
      if previous.id is distinct from eid then perform private.canary_use_id(eid); end if;
      if choice = 'blocked' then
        -- A repeat must not detach a blocked account that changed address.
        if previous.rule='blocked' then
          if target is not null and previous.subject is null then
            update private.canary_rules set subject=target where id=previous.id;
          elsif target<>previous.subject then
            insert into private.canary_links values(previous.id,target) on conflict do nothing;
          end if;
        else
          insert into private.canary_blocks(id,email,blocked_at) values(eid,mail,clock_timestamp())
            on conflict(id) do update set lifted_at=null, blocked_at=excluded.blocked_at;
        end if;
      else
        delete from private.canary_rules where email = mail;
        insert into private.canary_rules(id,email,rule,subject,since,actor)
          values(eid,mail,choice,target,clock_timestamp(),p_actor);
        perform private.canary_log(p_actor,op,eid,mail,previous.rule,choice,target);
      end if;
    when 'unexcept' then
      delete from private.canary_rules where id = eid returning * into previous;
      if found then
        update private.canary_blocks set lifted_at = clock_timestamp()
          where id = eid and lifted_at is null;
        perform private.canary_log(p_actor,op,eid,case when not previous.redacted then previous.email end,
          previous.rule,null,previous.subject);
      end if;
    when 'invite' then
      item := private.canary_invite(p_actor,eid,mail,(p_change->>'endsOn')::date::timestamptz);
      answer := answer || jsonb_build_object('item',item);
    when 'end' then
      item := private.canary_end(p_actor,eid);
      answer := answer || jsonb_build_object('item',item);
    when 'forget' then perform private.canary_forget(p_actor,eid);
    else raise exception 'CANARY_INVALID' using errcode='22023';
  end case;
  if p_valid_until <= clock_timestamp() then
    raise exception 'CANARY_SECOND_STEP' using errcode='42501';
  end if;
  select answer || jsonb_build_object('revision',revision) into answer from private.canary_policy;
  insert into private.canary_receipts(id,actor,entry,intent,answer) values(k,p_actor,eid,p_change,answer);
  return answer;
end $$;

create function private.canary_admin_list(p_actor uuid, p_before timestamptz default null,
  p_before_id uuid default null)
returns jsonb language sql stable security definer set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
  select private.canary_list(p_actor,p_before,p_before_id) || jsonb_build_object(
    'revision',p.revision,'team',jsonb_build_object('isOn',p.enabled,
      'changedAt',p.changed_at,'changedBy',u.email),
    'exceptions',coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'email',r.email,'rule',r.rule,'since',r.since,'by',a.email) order by r.email)
      from private.canary_rules r left join auth.users a on a.id = r.actor),'[]'),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'email',email,'blockedAt',since) order by email)
      from private.canary_rules where rule = 'blocked'),'[]'))
  from private.canary_policy p left join auth.users u on u.id = p.changed_by
$$;

create function private.canary_record(p_actor uuid, p_before timestamptz default null,
  p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
begin
  if not private.canary_is_manager(p_actor) then
    raise exception 'CANARY_NOT_ALLOWED' using errcode='42501';
  end if;
  return (with page as (
    select * from private.canary_events where at > statement_timestamp() - interval '2 years'
      and (p_before is null or (at,id) < (p_before,p_before_id))
    order by at desc,id desc limit 26
  ), shown as (select * from page order by at desc,id desc limit 25)
  select jsonb_build_object('more',(select count(*)>25 from page),
    'items',coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'action',e.action,
      'by',u.email,'about',e.about,'from',e.prior,'to',e.result) order by e.at desc,e.id desc),'[]'))
    from shown e left join auth.users u on u.id = e.actor);
end $$;

-- The install ID is private to one account. No global uniqueness check, no
-- cross-account existence signal, and no dependence on Canary eligibility.
create function private.canary_report(p_user_id uuid,p_install_id uuid,
  p_channel text default null,p_version text default null,p_build bigint default null)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
declare stamp timestamptz;
begin
  perform 1 from auth.users where id = p_user_id for share;
  if not found or private.canary_address(p_user_id) is null then
    raise exception 'CANARY_NOT_ALLOWED' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('install:' || p_user_id::text,0));
  stamp := clock_timestamp();
  if p_channel is null and p_version is null and p_build is null then
    delete from private.canary_installs where owner_id = p_user_id and install_id = p_install_id;
    insert into private.canary_withdrawals as w values(p_user_id,stamp::date,array[p_install_id])
      on conflict(owner_id,day) do update set ids=array_append(w.ids,p_install_id)
      where cardinality(w.ids)<48 and not p_install_id=any(w.ids);
    return;
  end if;
  if exists (select from private.canary_withdrawals where owner_id=p_user_id
      and day >= stamp::date-1 and p_install_id=any(ids)) then return; end if;
  if exists (select from private.canary_withdrawals where owner_id=p_user_id
      and day >= stamp::date-1 and cardinality(ids)=48) then
    raise exception 'CANARY_LIMIT' using errcode='PT429';
  end if;
  insert into private.canary_report_limits as q values(p_user_id,stamp::date,1)
    on conflict (owner_id) do update set day = excluded.day,
      reports = case when q.day = excluded.day then q.reports+1 else 1 end
    where q.day <> excluded.day or q.reports < 24;
  if not found then raise exception 'CANARY_LIMIT' using errcode='PT429'; end if;
  insert into private.canary_installs(owner_id,install_id,channel,version,build,reported_at)
    values(p_user_id,p_install_id,p_channel,p_version,p_build,stamp)
    on conflict (owner_id,install_id) do update set channel=excluded.channel,
      version=excluded.version,build=excluded.build,reported_at=excluded.reported_at;
  delete from private.canary_installs where owner_id = p_user_id and install_id in (
    select install_id from private.canary_installs where owner_id = p_user_id
    order by reported_at desc,list_key desc offset 20);
end $$;

create function private.canary_install_list(p_actor uuid, p_tenant text, p_after uuid default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
declare stamp timestamptz := statement_timestamp();
begin
  if not private.canary_is_manager(p_actor) then
    raise exception 'CANARY_NOT_ALLOWED' using errcode='42501';
  end if;
  return (with page as (
    select owner_id from private.canary_installs
    where (p_after is null or owner_id > p_after) and reported_at > stamp - interval '90 days'
    group by owner_id having bool_or(channel='canary') or count(distinct channel) >= 2
    order by owner_id limit 51
  ), shown as (select owner_id from page order by owner_id limit 50)
  select jsonb_build_object(
    'next',case when (select count(*) from page)>50 then
      (select owner_id from shown order by owner_id desc limit 1) end,
    'people',coalesce(jsonb_agg(jsonb_build_object(
      'personId',u.id,'email',u.email,'access',d.access,'block',d.block,
      'installs',(select jsonb_agg(jsonb_build_object(
        'key',list_key,'channel',channel,'version',version,'build',build,
        'lastReportAt',reported_at,'state',case when reported_at >= stamp - interval '14 days'
          then 'recent' else 'unknown' end) order by reported_at desc,list_key)
        from private.canary_installs where owner_id=u.id and reported_at > stamp - interval '90 days')
    ) order by u.id),'[]')) from shown join auth.users u on u.id=shown.owner_id
    cross join lateral private.canary_decision(u.id,p_tenant) d);
end $$;

alter function private.canary_cleanup(integer) rename to canary_original_cleanup;
revoke all on function private.canary_original_cleanup(integer) from service_role;
create function private.canary_cleanup(p_limit integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
declare counts jsonb; stamp timestamptz := clock_timestamp(); overdue integer;
begin
  perform 1 from private.canary_policy for update;
  perform set_config('canary.disposal','on',true);
  counts := private.canary_original_cleanup(p_limit);
  perform set_config('canary.disposal','off',true);
  delete from private.canary_receipts where id in (select id from private.canary_receipts
    where at <= stamp - interval '24 hours' order by at limit p_limit);
  delete from private.canary_events where id in (select id from private.canary_events
    where at <= stamp - interval '2 years' order by at limit p_limit);
  delete from private.canary_withdrawals where (owner_id,day) in (
    select owner_id,day from private.canary_withdrawals where day < stamp::date-1
    order by day limit p_limit for update skip locked);
  delete from private.canary_report_limits where owner_id in (select owner_id from private.canary_report_limits
    where day < stamp::date order by day limit p_limit for update skip locked);
  delete from private.canary_installs where list_key in (select list_key from private.canary_installs
    where reported_at <= stamp - interval '90 days' order by reported_at limit p_limit for update skip locked);
  select (select count(*) from private.canary_installs where reported_at <= stamp - interval '90 days')
    + (select count(*) from private.canary_withdrawals where day < stamp::date-2)
    + (select count(*) from private.canary_report_limits where day < stamp::date-2)
    + (select count(*) from private.canary_events where at <= stamp - interval '2 years')
    + (select count(*) from private.canary_receipts where at < stamp - interval '2 days') into overdue;
  return counts || jsonb_build_object('late',(counts->>'late')::integer + overdue);
end $$;
revoke all on function private.canary_staff(uuid,text) from public, anon, authenticated, service_role;
revoke all on function private.canary_decision(uuid,text) from public, anon, authenticated, service_role;
revoke all on function private.canary_require_manager(uuid) from public, anon, authenticated, service_role;
revoke all on function private.canary_log(uuid,text,uuid,text,text,text,uuid) from public, anon, authenticated, service_role;
revoke all on function private.canary_redact(uuid,text) from public, anon, authenticated, service_role;
revoke all on function private.canary_track() from public, anon, authenticated, service_role;
revoke all on function private.canary_erase_account() from public, anon, authenticated, service_role;
revoke all on function private.canary_access_v2(uuid,text) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_access_v2(uuid,text) review=canary-admin
grant execute on function private.canary_access_v2(uuid,text) to service_role;
revoke all on function private.canary_access(uuid) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_access(uuid) review=canary-admin
grant execute on function private.canary_access(uuid) to service_role;
revoke all on function private.canary_accept(uuid,uuid) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_accept(uuid,uuid) review=canary-admin
grant execute on function private.canary_accept(uuid,uuid) to service_role;
revoke all on function private.canary_leave(uuid,uuid) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_leave(uuid,uuid) review=canary-admin
grant execute on function private.canary_leave(uuid,uuid) to service_role;
revoke all on function private.canary_change(uuid,jsonb,timestamptz,text) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_change(uuid,jsonb,timestamptz,text) review=canary-admin
grant execute on function private.canary_change(uuid,jsonb,timestamptz,text) to service_role;
revoke all on function private.canary_admin_list(uuid,timestamptz,uuid) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_admin_list(uuid,timestamptz,uuid) review=canary-admin
grant execute on function private.canary_admin_list(uuid,timestamptz,uuid) to service_role;
revoke all on function private.canary_record(uuid,timestamptz,uuid) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_record(uuid,timestamptz,uuid) review=canary-admin
grant execute on function private.canary_record(uuid,timestamptz,uuid) to service_role;
revoke all on function private.canary_report(uuid,uuid,text,text,bigint) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_report(uuid,uuid,text,text,bigint) review=canary-admin
grant execute on function private.canary_report(uuid,uuid,text,text,bigint) to service_role;
revoke all on function private.canary_install_list(uuid,text,uuid) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_install_list(uuid,text,uuid) review=canary-admin
grant execute on function private.canary_install_list(uuid,text,uuid) to service_role;
revoke all on function private.canary_cleanup(integer) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.canary_cleanup(integer) review=canary-admin
grant execute on function private.canary_cleanup(integer) to service_role;
