-- The parents of each student as the center knows them: who was invited, who
-- accepted, who staff verified. The record belongs to the workspace and stays
-- when the parent deletes their own account.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table private.parent_portal_guardians (
  id uuid primary key default gen_random_uuid(),
  partner text not null,
  ws_id uuid not null,
  contact_id uuid not null references public.workspace_users(id) on delete cascade,
  -- Both are cleared when staff remove the parent.
  name text check (char_length(name) between 1 and 120),
  email text check (email = lower(email) and char_length(email) between 3 and 320),
  -- The latest invite. Whoever accepted it is this parent's account.
  invite_id uuid references public.tulearn_parent_invites(id) on delete set null,
  -- Links of accounts this record replaced, so each parent is listed once.
  past_links uuid[] not null default '{}',
  created_by uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default statement_timestamp(),
  removed_at timestamptz,
  check ((removed_at is null) = (name is not null and email is not null)),
  foreign key (ws_id, partner) references private.parent_portal_partners(ws_id, partner)
    on delete cascade
);
create unique index parent_portal_guardians_one_email
  on private.parent_portal_guardians(ws_id, partner, contact_id, email) where removed_at is null;
create index parent_portal_guardians_contact on private.parent_portal_guardians(contact_id);
create index parent_portal_guardians_invite on private.parent_portal_guardians(invite_id);
create index tulearn_parent_invites_pending_address
  on public.tulearn_parent_invites (lower(btrim(parent_email))) where status = 'pending';
create index parent_portal_verifications_parent
  on private.parent_portal_verifications (parent_id);
alter table private.parent_portal_guardians enable row level security;
revoke all on table private.parent_portal_guardians from public, anon, authenticated, service_role;

-- A contact merge must not drop a student's parents.
-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.contact_merge_unmoved_links()
 RETURNS TABLE(link_schema text, link_table text, link_column text, kind text)
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select n.nspname::text, c.relname::text, a.attname::text,
    case when concat_ws('.', c.relname, a.attname) = any (array[
        'calendar_event_virtual_participants.user_id',
        'external_user_monthly_report_logs.user_id',
        'external_user_monthly_reports.user_id',
        'healthcare_checkups.patient_id',
        'payroll_run_items.user_id',
        'user_group_post_checks.user_id',
        'user_linked_promotions.user_id',
        'workspace_promotions.owner_id',
        'finance_invoices.customer_id',
        'guest_users_lead_generation.user_id',
        'product_stock_changes.creator_id',
        'user_feedbacks.creator_id',
        'user_feedbacks.user_id',
        'user_group_attendance.user_id',
        'user_indicators.user_id',
        'workforce_contracts.user_id',
        'workspace_user_groups_users.user_id',
        'workspace_user_linked_users.virtual_user_id',
        'workspace_user_status_changes.user_id'
      ]) then 'moved'
    else case c.relname
      when 'workspace_tutoring_sessions' then 'tutoring_sessions'
      when 'tutoring_absence_credits' then 'absence_credits'
      when 'tutoring_absence_followups' then 'tutoring_records'
      when 'tutoring_notification_receipts' then 'tutoring_records'
      when 'tutoring_weak_support_reviews' then 'tutoring_records'
      when 'workspace_tutoring_hours_overrides' then 'tutoring_records'
      when 'workspace_tutoring_learner_preferences' then 'tutoring_records'
      when 'tulearn_parent_student_links' then 'parent_links'
      when 'tulearn_parent_invites' then 'parent_links'
      when 'parent_portal_guardians' then 'parent_links'
      when 'finance_contact_bank_accounts' then 'bank_accounts'
      when 'finance_bill_split_participants' then 'bill_splits'
      when 'workspace_user_profile_links' then 'profile_links'
      when 'workspace_user_profile_link_submissions' then 'profile_links'
      when 'user_group_post_check_logs' then 'post_history'
      when 'post_email_queue' then 'email_history'
      when 'user_report_email_queue' then 'email_history'
      when 'people_persons' then 'people'
      when 'inventory_owners' then 'stock_owners'
      when 'topic_announcements' then 'announcements'
      when 'topic_announcement_contacts' then 'announcements'
      when 'calendar_event_guests' then 'calendar_guests'
      when 'mail_sender_blocks' then 'mail_blocks'
      else 'other'
    end end
  from pg_constraint k
  cross join lateral unnest(k.conkey, k.confkey) as pair(link_attnum, contact_attnum)
  join pg_attribute target on target.attrelid = k.confrelid
    and target.attnum = pair.contact_attnum and target.attname = 'id'
  join pg_attribute a on a.attrelid = k.conrelid and a.attnum = pair.link_attnum
  join pg_class c on c.oid = k.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  where k.contype = 'f'
    and k.conparentid = 0
    and k.confrelid = 'public.workspace_users'::regclass
    and (
      -- Deleted with the contact, unless the rows only describe the account link
      -- of the removed contact.
      (k.confdeltype = 'c' and concat_ws('.', c.relname, a.attname) <> all (array[
        'contact_account_link_invitations.contact_id',
        'contact_account_provisioned_profiles.profile_id'
      ]))
      -- Kept without the contact, where the contact is part of the data.
      or (k.confdeltype in ('n', 'd') and concat_ws('.', c.relname, a.attname) = any (array[
        'calendar_event_guests.contact_id',
        'finance_bill_split_participants.contact_id',
        'mail_sender_blocks.contact_id',
        'people_persons.contact_id',
        'topic_announcement_contacts.workspace_user_id',
        'topic_announcements.teacher_workspace_user_id',
        'workspace_tutoring_sessions.teacher_user_id',
        'inventory_owners.linked_workspace_user_id'
      ]))
    )
  group by 1, 2, 3, 4
  order by 1, 2, 3
$function$;
revoke all on function private.contact_merge_unmoved_links()
  from public, anon, authenticated, service_role;

-- When an account is deleted, sharing with it stops everywhere. The student's
-- own records are not touched.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_close_parents(p_parent_ids uuid[]) returns void
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
  -- Links first: a verification in progress holds its link, so the next
  -- statements see what it added.
  update public.tulearn_parent_student_links
  set status = 'revoked', revoked_at = statement_timestamp(), updated_at = statement_timestamp()
  where parent_user_id = any(p_parent_ids) and status <> 'revoked';
  update private.parent_portal_verifications set revoked_at = statement_timestamp()
  where parent_id = any(p_parent_ids) and revoked_at is null;
  update private.parent_portal_releases r set revoked_at = statement_timestamp()
  from private.parent_portal_verifications v
  where v.id = r.verification_id and v.parent_id = any(p_parent_ids) and r.revoked_at is null;
  delete from private.parent_portal_devices where parent_id = any(p_parent_ids);
$$;
revoke all on function private.parent_portal_close_parents(uuid[])
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.parent_portal_account_deleted() returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  update public.tulearn_parent_invites
  set status = 'revoked', revoked_at = statement_timestamp(), updated_at = statement_timestamp()
  where status = 'pending' and nullif(lower(btrim(old.email)), '') = lower(btrim(parent_email));
  perform private.parent_portal_close_parents(array[old.id]);
  return old;
end;
$$;
revoke all on function private.parent_portal_account_deleted()
  from public, anon, authenticated, service_role;
create trigger parent_portal_account_deleted after delete on auth.users
  for each row execute function private.parent_portal_account_deleted();

-- Accounts deleted before the trigger existed.
select private.parent_portal_close_parents(coalesce(array_agg(distinct l.parent_user_id), '{}'))
from public.tulearn_parent_student_links l
where not exists (select 1 from auth.users u where u.id = l.parent_user_id);

-- Text to search by: lower case, without Vietnamese marks.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_plain(p_text text) returns text
language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  select translate(regexp_replace(normalize(lower(coalesce(p_text, '')), NFD),
    '[\u0300-\u036f]', '', 'g'), 'đ', 'd');
$$;
revoke all on function private.parent_portal_plain(text)
  from public, anon, authenticated, service_role;

-- Every parent of every student, with where they are on the way to reading:
--   cancelled -> invited -> (expired) -> to_verify -> verified
-- 'stopped' ended sharing, 'unavailable' cannot read now (archived student,
-- changed account or suspended parent), 'account_deleted' has no account left.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_guardian_states(p_partner text, p_ws_id uuid)
returns table (
  guardian_id uuid, contact_id uuid, name text, email text, status text,
  link_id uuid, link_active boolean, verification_id uuid, verified_at timestamptz,
  invited_at timestamptz, expires_at timestamptz
)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  with recorded as materialized (
    select g.id, g.contact_id, g.name, g.email, i.status as invite, i.created_at as invited_at,
      i.expires_at, l.id as link_id
    from private.parent_portal_guardians g
    left join public.tulearn_parent_invites i on i.id = g.invite_id
    left join lateral (
      select x.id from public.tulearn_parent_student_links x
      where i.status = 'accepted' and x.ws_id = g.ws_id
        and x.student_workspace_user_id = g.contact_id
        and x.parent_user_id = i.parent_user_id and x.accepted_at is not null
        and (x.status = 'active' or x.id <> all(g.past_links))
      order by x.status = 'active' desc, private.parent_portal_main_link(p_partner, x.id) desc,
        x.created_at desc limit 1
    ) l on true
    where g.partner = p_partner and g.ws_id = p_ws_id and g.removed_at is null
  ), everyone as (
    select * from recorded
    union all
    -- Links made another way, while they work or until staff handle a deleted account.
    select null, l.student_workspace_user_id, nullif(btrim(u.display_name), ''), null,
      null, null, null, l.id
    from public.tulearn_parent_student_links l
    left join public.users u on u.id = l.parent_user_id
    where l.ws_id = p_ws_id and l.accepted_at is not null
      and (l.status = 'active'
        or not exists (select 1 from auth.users a where a.id = l.parent_user_id))
      and private.parent_portal_main_link(p_partner, l.id)
      -- A Learn link of a parent already listed adds nothing here.
      and not exists (
        select 1 from recorded r
        left join public.tulearn_parent_student_links same on same.id = r.link_id
        where r.link_id = l.id or (same.status = 'active' and same.ws_id = l.ws_id
          and same.parent_user_id = l.parent_user_id
          and same.student_workspace_user_id = l.student_workspace_user_id)
      )
      and (l.status = 'active' or not exists (
        select 1 from private.parent_portal_guardians g
        where g.partner = p_partner and g.ws_id = p_ws_id
          and g.contact_id = l.student_workspace_user_id and l.id = any(g.past_links)
      ))
  )
  select e.id, e.contact_id, e.name, e.email,
    case
      when l.id is not null then case
        when not exists (select 1 from auth.users a where a.id = l.parent_user_id)
          then 'account_deleted'
        when l.status <> 'active' or v.revoked_at is not null then 'stopped'
        when not private.parent_portal_link_ready(p_ws_id, l.id) then 'unavailable'
        when v.id is null then 'to_verify'
        else 'verified' end
      when e.invite = 'pending' and e.expires_at > statement_timestamp() then 'invited'
      when e.invite in ('pending', 'expired', 'accepted') then 'expired'
      else 'cancelled'
    end,
    l.id, coalesce(l.status = 'active', false), case when v.revoked_at is null then v.id end,
    v.verified_at, e.invited_at, e.expires_at
  from everyone e
  left join public.tulearn_parent_student_links l on l.id = e.link_id
  left join private.parent_portal_verifications v on v.link_id = l.id
    and v.partner = p_partner and v.accepted_at = l.accepted_at;
$$;
revoke all on function private.parent_portal_guardian_states(text, uuid)
  from public, anon, authenticated, service_role;

-- One page of students with their parents. The counts cover every state, so
-- each filter shows how many students it holds.
create function private.staff_parent_portal_accounts(
  p_partner text, p_ws_id uuid, p_search text default null, p_group_id uuid default null,
  p_state text default null, p_limit integer default 50, p_offset integer default 0
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  needle text := private.parent_portal_plain(nullif(btrim(p_search), ''));
begin
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset < 0
     or p_state not in ('attention', 'none', 'invited', 'verified') then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  return (
    with members as materialized (
      select m.contact_id, m.group_id, g.name
      from private.parent_portal_classes(p_ws_id) m
      join public.workspace_user_groups g on g.id = m.group_id
    ), parents as materialized (
      select * from private.parent_portal_guardian_states(p_partner, p_ws_id)
    ), students as materialized (
      select c.id, coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), '')) as name,
        exists (select 1 from public.workspace_user_linked_users a
          where a.ws_id = p_ws_id and a.virtual_user_id = c.id) as has_account,
        case
          when bool_or(p.status in ('to_verify', 'account_deleted', 'expired', 'unavailable', 'cancelled'))
            then 'attention'
          when bool_or(p.status = 'verified') then 'verified'
          when bool_or(p.status = 'invited') then 'invited'
          else 'none'
        end as state
      from public.workspace_users c
      left join parents p on p.contact_id = c.id
      where c.ws_id = p_ws_id and c.archived is false
        and (c.archived_until is null or c.archived_until <= statement_timestamp())
        and (p.contact_id is not null or exists (select 1 from members m where m.contact_id = c.id))
        and (p_group_id is null or exists (
          select 1 from members m where m.contact_id = c.id and m.group_id = p_group_id))
      group by c.id
    ), found as materialized (
      select s.* from students s
      where needle = '' or position(needle in private.parent_portal_plain(s.name)) > 0
        or exists (select 1 from parents p where p.contact_id = s.id
          and (position(needle in private.parent_portal_plain(p.name)) > 0
            or position(needle in private.parent_portal_plain(p.email)) > 0))
    ), page as (
      select f.*, row_number() over (order by f.name nulls last, f.id) as ord
      from found f where p_state is null or f.state = p_state
      order by f.name nulls last, f.id limit p_limit offset p_offset
    )
    select jsonb_build_object(
      'counts', (select jsonb_build_object('all', count(*),
        'attention', count(*) filter (where state = 'attention'),
        'none', count(*) filter (where state = 'none'),
        'invited', count(*) filter (where state = 'invited'),
        'verified', count(*) filter (where state = 'verified')) from found),
      'students', coalesce((select jsonb_agg(jsonb_build_object(
        'contactId', s.id, 'name', s.name, 'hasAccount', s.has_account, 'state', s.state,
        'classes', coalesce((select jsonb_agg(m.name order by lower(m.name), m.group_id)
          from members m where m.contact_id = s.id), '[]'::jsonb),
        'parents', coalesce((select jsonb_agg(jsonb_build_object(
          'guardianId', p.guardian_id, 'linkId', p.link_id, 'verificationId', p.verification_id,
          'name', p.name, 'email', p.email, 'status', p.status, 'linkActive', p.link_active,
          'invitedAt', p.invited_at, 'expiresAt', p.expires_at, 'verifiedAt', p.verified_at)
          order by p.name nulls last, p.guardian_id, p.link_id)
          from parents p where p.contact_id = s.id), '[]'::jsonb)) order by s.ord)
        from page s), '[]'::jsonb))
  );
end;
$$;

-- Saves a parent and the invite to email them. With p_guardian_id it invites a
-- recorded parent again; with p_link_id it takes over a link made another way
-- whose account is gone. The older invite stops working.
create function private.staff_parent_portal_invite(
  p_partner text, p_ws_id uuid, p_actor uuid, p_contact_id uuid,
  p_guardian_id uuid, p_link_id uuid, p_name text, p_email text,
  p_token_hash text, p_expires_at timestamptz
) returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  guardian private.parent_portal_guardians%rowtype;
  known record;
  clean_name text := btrim(coalesce(p_name, ''));
  clean_email text := lower(btrim(coalesce(p_email, '')));
  invite uuid;
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if char_length(clean_name) not between 1 and 120 or char_length(clean_email) > 320
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     or p_token_hash !~ '^[0-9a-f]{64}$' or p_expires_at <= statement_timestamp()
     or p_expires_at is null or num_nonnulls(p_guardian_id, p_link_id) > 1 then
    raise exception 'parent_portal_invite_invalid' using errcode = '22023';
  end if;
  -- One change at a time for each student.
  perform 1 from public.workspace_users c
  where c.id = p_contact_id and c.ws_id = p_ws_id and c.archived is false
    and (c.archived_until is null or c.archived_until <= statement_timestamp())
  for no key update;
  if not found then
    raise exception 'parent_portal_student_missing' using errcode = 'P0002';
  end if;
  if p_actor is null or private.parent_portal_own_family(p_ws_id, p_contact_id, p_actor)
     or exists (
       select 1 from public.workspace_user_linked_users a
       join auth.users u on u.id = a.platform_user_id
       where a.ws_id = p_ws_id and a.virtual_user_id = p_contact_id
         and lower(btrim(u.email)) = clean_email
     )
     or exists (select 1 from auth.users u
       where u.id = p_actor and lower(btrim(u.email)) = clean_email) then
    raise exception 'parent_portal_self_verification' using errcode = '42501';
  end if;

  if p_guardian_id is not null or p_link_id is not null then
    -- An acceptance in progress finishes first, so its link is seen here.
    perform 1 from public.tulearn_parent_invites i
    join private.parent_portal_guardians g on g.invite_id = i.id
    where g.id = p_guardian_id and g.partner = p_partner and g.ws_id = p_ws_id for update of i;
    select * into known from private.parent_portal_guardian_states(p_partner, p_ws_id) s
    where s.contact_id = p_contact_id
      and case when p_guardian_id is not null then s.guardian_id = p_guardian_id
        else s.guardian_id is null and s.link_id = p_link_id end;
    if not found then
      raise exception 'parent_portal_guardian_missing' using errcode = 'P0002';
    end if;
    if known.link_active then
      raise exception 'parent_portal_guardian_linked' using errcode = '55000';
    end if;
    if known.status = 'invited'
       and known.invited_at > statement_timestamp() - interval '1 minute' then
      raise exception 'parent_portal_invite_recent' using errcode = '55000';
    end if;
  end if;
  if p_guardian_id is null and (
    select count(*) from private.parent_portal_guardians g
    where g.contact_id = p_contact_id and g.removed_at is null
  ) >= 10 then
    raise exception 'parent_portal_guardian_limit' using errcode = '54000';
  end if;

  insert into public.tulearn_parent_invites (
    ws_id, student_workspace_user_id, parent_email, token_hash, invited_by, expires_at,
    learn_access
  ) values (
    p_ws_id, p_contact_id, clean_email, p_token_hash, p_actor, p_expires_at, false
  ) returning id into invite;

  if p_guardian_id is not null then
    select * into guardian from private.parent_portal_guardians where id = p_guardian_id for update;
    update private.parent_portal_guardians
    set name = clean_name, email = clean_email, invite_id = invite,
      past_links = array_remove(array_append(past_links, known.link_id), null),
      updated_by = p_actor, updated_at = statement_timestamp()
    where id = p_guardian_id;
    -- The replaced invite stops working, and an address typed wrong is not kept.
    delete from public.tulearn_parent_invites where id = guardian.invite_id;
  else
    insert into private.parent_portal_guardians (
      partner, ws_id, contact_id, name, email, invite_id, past_links, created_by, updated_by
    ) values (
      p_partner, p_ws_id, p_contact_id, clean_name, clean_email, invite,
      array_remove(array[p_link_id], null), p_actor, p_actor
    ) returning * into guardian;
  end if;
  return guardian.id;
exception when unique_violation then
  raise exception 'parent_portal_guardian_exists' using errcode = '23505';
end;
$$;

-- Every change to a student's parents locks the student first, so two changes at
-- once wait for each other.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_lock_guardian(p_partner text, p_ws_id uuid, p_guardian_id uuid)
returns void
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
  select 1 from public.workspace_users c
  where c.id = (select g.contact_id from private.parent_portal_guardians g
    where g.id = p_guardian_id and g.partner = p_partner and g.ws_id = p_ws_id)
  for no key update;
$$;
revoke all on function private.parent_portal_lock_guardian(text, uuid, uuid)
  from public, anon, authenticated, service_role;

-- Stops an invite nobody accepted yet. Also used when its email is not sent;
-- p_token_hash then limits it to that invite.
create function private.staff_parent_portal_cancel_invite(
  p_partner text, p_ws_id uuid, p_actor uuid, p_guardian_id uuid, p_token_hash text default null
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor is null then
    raise exception 'parent_portal_actor_required' using errcode = '42501';
  end if;
  perform private.parent_portal_lock_guardian(p_partner, p_ws_id, p_guardian_id);
  update public.tulearn_parent_invites i
  set status = 'revoked', revoked_at = statement_timestamp(), updated_at = statement_timestamp()
  from private.parent_portal_guardians g
  where g.id = p_guardian_id and g.partner = p_partner and g.ws_id = p_ws_id
    and g.removed_at is null and i.id = g.invite_id and i.status = 'pending'
    and (p_token_hash is null or i.token_hash = p_token_hash);
  if not found then
    raise exception 'parent_portal_invite_missing' using errcode = 'P0002';
  end if;
  update private.parent_portal_guardians
  set updated_by = p_actor, updated_at = statement_timestamp() where id = p_guardian_id;
end;
$$;

-- Takes a parent off the list and clears their name and email. A parent whose
-- account can still be linked has to be stopped first.
create function private.staff_parent_portal_remove_guardian(
  p_partner text, p_ws_id uuid, p_actor uuid, p_guardian_id uuid, p_link_id uuid
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  known record;
begin
  if p_actor is null then
    raise exception 'parent_portal_actor_required' using errcode = '42501';
  end if;
  if num_nonnulls(p_guardian_id, p_link_id) <> 1 then
    raise exception 'parent_portal_guardian_invalid' using errcode = '22023';
  end if;
  perform private.parent_portal_lock_guardian(p_partner, p_ws_id, p_guardian_id);
  -- An acceptance waits here, so it cannot add a link to a removed parent.
  perform 1 from public.tulearn_parent_invites i
  join private.parent_portal_guardians g on g.invite_id = i.id
  where g.id = p_guardian_id for update of i;
  select * into known from private.parent_portal_guardian_states(p_partner, p_ws_id) s
  where case when p_guardian_id is not null then s.guardian_id = p_guardian_id
    else s.guardian_id is null and s.link_id = p_link_id end;
  if not found then
    raise exception 'parent_portal_guardian_missing' using errcode = 'P0002';
  end if;
  if known.link_active then
    raise exception 'parent_portal_guardian_linked' using errcode = '55000';
  end if;
  if p_guardian_id is null then
    insert into private.parent_portal_guardians (
      partner, ws_id, contact_id, past_links, created_by, updated_by, removed_at
    ) values (
      p_partner, p_ws_id, known.contact_id, array[p_link_id], p_actor, p_actor,
      statement_timestamp()
    );
    return;
  end if;
  delete from public.tulearn_parent_invites i
  where i.ws_id = p_ws_id and i.student_workspace_user_id = known.contact_id
    and lower(i.parent_email) = known.email and not i.learn_access;
  update private.parent_portal_guardians
  set name = null, email = null, invite_id = null,
    past_links = array_remove(array_append(past_links, known.link_id), null),
    removed_at = statement_timestamp(), updated_by = p_actor, updated_at = statement_timestamp()
  where id = p_guardian_id;
  -- Only keep a removal record when it hides a previous link.
  delete from private.parent_portal_guardians
  where id = p_guardian_id and removed_at is not null and cardinality(past_links) = 0;
end;
$$;

-- Ends the connection between a parent and a student: staff turned down whoever
-- accepted, or the family asked. Coming back takes a new invite, a new
-- acceptance and a new verification.
create function private.staff_parent_portal_disconnect(
  p_partner text, p_ws_id uuid, p_actor uuid, p_link_id uuid
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  link public.tulearn_parent_student_links%rowtype;
begin
  if not exists (select 1 from private.parent_portal_partners
                 where partner = p_partner and ws_id = p_ws_id) then
    raise exception 'parent_portal_partner_missing' using errcode = 'P0002';
  end if;
  select * into link from public.tulearn_parent_student_links
  where id = p_link_id and ws_id = p_ws_id and status = 'active';
  if not found then
    raise exception 'parent_portal_link_unavailable' using errcode = 'P0002';
  end if;
  if p_actor is null
     or private.parent_portal_own_family(p_ws_id, link.student_workspace_user_id, p_actor) then
    raise exception 'parent_portal_self_verification' using errcode = '42501';
  end if;
  -- An invite still in an inbox would bring them back. Invites come before
  -- links, the order an acceptance locks them in.
  update public.tulearn_parent_invites i
  set status = 'revoked', revoked_at = statement_timestamp(), updated_at = statement_timestamp()
  from auth.users u
  where u.id = link.parent_user_id and i.ws_id = p_ws_id
    and i.student_workspace_user_id = link.student_workspace_user_id and i.status = 'pending'
    and lower(btrim(i.parent_email)) = lower(btrim(u.email));
  -- A Learn link ends too.
  update public.tulearn_parent_student_links
  set status = 'revoked', revoked_at = statement_timestamp(), updated_at = statement_timestamp()
  where ws_id = p_ws_id and parent_user_id = link.parent_user_id
    and student_workspace_user_id = link.student_workspace_user_id and status <> 'revoked';
  update private.parent_portal_verifications set revoked_at = statement_timestamp()
  where ws_id = p_ws_id and parent_id = link.parent_user_id
    and contact_id = link.student_workspace_user_id and revoked_at is null;
  update private.parent_portal_releases r set revoked_at = statement_timestamp()
  from private.parent_portal_verifications v
  where v.id = r.verification_id and v.ws_id = p_ws_id and v.parent_id = link.parent_user_id
    and v.contact_id = link.student_workspace_user_id and r.revoked_at is null;
end;
$$;

-- Whether deleting this account ends a parent's view of a child, so the
-- deletion page can say so first.
create function private.account_deletion_ends_parent_access(p_actor_id uuid) returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from private.parent_portal_verifications v
    where v.parent_id = p_actor_id and v.revoked_at is null
  );
$$;

revoke all on function
  private.staff_parent_portal_accounts(text, uuid, text, uuid, text, integer, integer),
  private.staff_parent_portal_invite(text, uuid, uuid, uuid, uuid, uuid, text, text, text, timestamptz),
  private.staff_parent_portal_cancel_invite(text, uuid, uuid, uuid, text),
  private.staff_parent_portal_remove_guardian(text, uuid, uuid, uuid, uuid),
  private.staff_parent_portal_disconnect(text, uuid, uuid, uuid),
  private.account_deletion_ends_parent_access(uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_accounts(text,uuid,text,uuid,text,integer,integer) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_accounts(text, uuid, text, uuid, text, integer, integer) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_invite(text,uuid,uuid,uuid,uuid,uuid,text,text,text,timestamptz) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_invite(text, uuid, uuid, uuid, uuid, uuid, text, text, text, timestamptz) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_cancel_invite(text,uuid,uuid,uuid,text) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_cancel_invite(text, uuid, uuid, uuid, text) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_remove_guardian(text,uuid,uuid,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_remove_guardian(text, uuid, uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_disconnect(text,uuid,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_disconnect(text, uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.account_deletion_ends_parent_access(uuid) review=service-role-parent-portal-accounts
grant execute on function private.account_deletion_ends_parent_access(uuid) to service_role;
commit;
