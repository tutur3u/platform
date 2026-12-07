-- Staff-only redelivery of catch-all mail into the recipient's own mailbox.
-- The Mail app re-ingests the stored MIME through its inbound resolver; these
-- objects hold the operator gate, the per-message audit and the soft archive.
create table private.mail_redelivery_audit (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null,
  actor_id uuid not null,
  target_mailbox_id uuid not null,
  target_message_id uuid not null,
  source_mailbox_id uuid not null,
  source_message_id uuid not null,
  raw_sha256 text not null check (raw_sha256 ~ '^[0-9a-f]{64}$'),
  -- Members whose view of the catch-all copy this operation archived.
  archived_member_ids uuid[] not null default '{}'::uuid[],
  created_at timestamptz not null default clock_timestamp(),
  constraint mail_redelivery_audit_source_target_key
    unique (source_message_id, target_mailbox_id)
);
alter table private.mail_redelivery_audit enable row level security;
revoke all on table private.mail_redelivery_audit
  from public, anon, authenticated, service_role;
-- Rows are written only by record_mail_redelivery; the server reads them to
-- leave recorded messages out of later runs.
grant select on table private.mail_redelivery_audit to service_role;

-- Read-only gate: the operator is verified staff and the address has exactly one
-- active personal mailbox whose identity is proven. Never provisions.
create function private.mail_redelivery_target(p_actor uuid, p_address text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  managed_domain private.mail_domains%rowtype;
  mailbox private.mail_mailboxes%rowtype;
  employee_route jsonb;
begin
  if not coalesce(private.mail_admin_actor_verified(p_actor), false) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  if p_address is null or length(p_address) > 254
    or p_address !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@tuturuuu[.]com$'
    or length(split_part(p_address, '@', 1)) > 64
  then
    return jsonb_build_object('error', 'invalid_input');
  end if;

  select * into managed_domain from private.mail_domains
    where domain = 'tuturuuu.com' and canonical_domain_id is null
    for share;
  if not found or managed_domain.status <> 'active' then
    return jsonb_build_object('error', 'domain_unavailable');
  end if;

  select * into mailbox from private.mail_mailboxes
    where lower(address) = p_address and domain_id = managed_domain.id
    for share;
  if not found then
    return jsonb_build_object('error', 'mailbox_not_found');
  end if;
  if mailbox.status <> 'active' or mailbox.archived_at is not null
    or mailbox.type <> 'personal' or mailbox.metadata ? 'mail_group'
  then
    return jsonb_build_object('error', 'mailbox_ineligible');
  end if;

  employee_route := private.employee_inbound_mailbox(p_address, managed_domain.id);
  if employee_route->'managed' = 'true'::jsonb then
    if employee_route->'mailbox'->>'id' is distinct from mailbox.id::text then
      return jsonb_build_object('error', 'mailbox_ineligible');
    end if;
  elsif employee_route->'managed' is distinct from 'false'::jsonb
    or not exists (
      select 1 from private.mail_mailbox_members owner_membership
      join auth.users owner_user on owner_user.id = owner_membership.user_id
      where owner_membership.mailbox_id = mailbox.id and owner_membership.role = 'owner'
        and owner_user.id = mailbox.created_by and lower(owner_user.email) = p_address
        and owner_user.email_confirmed_at is not null and owner_user.deleted_at is null
        and owner_user.is_anonymous is false and coalesce(owner_user.email_change, '') = ''
        and (owner_user.banned_until is null or owner_user.banned_until <= statement_timestamp())
    )
    or exists (
      select 1 from private.mail_mailbox_members other_owner
      where other_owner.mailbox_id = mailbox.id and other_owner.role = 'owner'
        and other_owner.user_id is distinct from mailbox.created_by
    )
  then
    return jsonb_build_object('error', 'identity_unverified');
  end if;

  return jsonb_build_object('mailboxId', mailbox.id, 'domainId', managed_domain.id);
end;
$$;
revoke all on function private.mail_redelivery_target(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.mail_redelivery_target(uuid, text)
  to service_role;

-- Records one verified redelivery and archives the catch-all copy for the
-- members of its mailbox, in one transaction. Nothing is deleted.
create function private.record_mail_redelivery(
  p_actor uuid,
  p_operation_id uuid,
  p_address text,
  p_source_message uuid,
  p_target_message uuid
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  target jsonb;
  target_mailbox uuid;
  source private.mail_messages%rowtype;
  delivered private.mail_messages%rowtype;
  source_sha text;
  audit_id uuid;
  archived uuid[];
begin
  target := private.mail_redelivery_target(p_actor, p_address);
  if target ? 'error' then
    return target;
  end if;
  target_mailbox := (target->>'mailboxId')::uuid;
  if p_operation_id is null then
    return jsonb_build_object('error', 'invalid_input');
  end if;

  select * into source from private.mail_messages
    where id = p_source_message
    for update;
  -- Whole-address equality only: a substring or pattern never selects mail.
  if not found or source.direction <> 'inbound'
    or source.delivery_route is distinct from 'catch_all'
    or lower(source.envelope_to) is distinct from p_address
    or source.mailbox_id = target_mailbox
    or source.status = 'quarantined'
  then
    return jsonb_build_object('error', 'source_ineligible');
  end if;
  select sha256 into source_sha from private.mail_raw_messages
    where id = source.raw_message_id;
  if source_sha is null or source_sha !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('error', 'source_ineligible');
  end if;

  -- The copy in the target mailbox must be visible, complete and built from the
  -- same MIME bytes. Message-ID, sender and subject are sender-controlled and
  -- prove nothing.
  select * into delivered from private.mail_messages
    where id = p_target_message and mailbox_id = target_mailbox
    for share;
  if not found
    or not exists (
      select 1 from private.mail_raw_messages raw
      where raw.id = delivered.raw_message_id and raw.sha256 = source_sha
    )
    or not exists (
      select 1 from private.mail_message_labels ml
      join private.mail_labels label on label.id = ml.label_id
      where ml.message_id = delivered.id and label.mailbox_id = target_mailbox
        and label.slug in ('inbox', 'blocked')
    )
    or (select count(*) from private.mail_attachments where message_id = delivered.id)
      < (select count(*) from private.mail_attachments where message_id = source.id)
  then
    return jsonb_build_object('error', 'delivery_unverified');
  end if;

  insert into private.mail_redelivery_audit (
    operation_id, actor_id, target_mailbox_id, target_message_id,
    source_mailbox_id, source_message_id, raw_sha256
  ) values (
    p_operation_id, p_actor, target_mailbox, delivered.id,
    source.mailbox_id, source.id, source_sha
  )
  on conflict (source_message_id, target_mailbox_id) do nothing
  returning id into audit_id;
  if audit_id is null then
    return jsonb_build_object('outcome', 'already_recorded', 'archivedMembers', 0);
  end if;

  -- Stored MIME and attachments are removed with their owning message. When the
  -- delivered copy reads the same MIME, the recipient's copy becomes the owner,
  -- as on a first delivery.
  if delivered.raw_message_id = source.raw_message_id then
    update private.mail_stored_objects
      set mailbox_id = target_mailbox, message_id = delivered.id
      where message_id = source.id;
  end if;

  with changed as (
    insert into private.mail_message_user_state (message_id, mailbox_id, user_id, archived_at)
    select source.id, source.mailbox_id, member.user_id, clock_timestamp()
    from private.mail_mailbox_members member
    where member.mailbox_id = source.mailbox_id
    on conflict (message_id, user_id) do update set archived_at = excluded.archived_at
      where mail_message_user_state.archived_at is null
    returning user_id
  )
  select coalesce(array_agg(user_id order by user_id), '{}'::uuid[]) into archived from changed;

  update private.mail_redelivery_audit set archived_member_ids = archived
    where id = audit_id;

  return jsonb_build_object('outcome', 'recorded', 'archivedMembers', cardinality(archived));
end;
$$;
revoke all on function private.record_mail_redelivery(uuid, uuid, text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.record_mail_redelivery(uuid, uuid, text, uuid, uuid)
  to service_role;
