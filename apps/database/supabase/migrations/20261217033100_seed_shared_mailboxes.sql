-- Seed first-class shared mailboxes on tuturuuu.com:
-- 1. Create marketing@tuturuuu.com as a shared mailbox owned by phucvo@tuturuuu.com.
-- 2. Convert contact@tuturuuu.com in place (preserving all existing messages and
--    threads) to a shared mailbox, add phucvo@tuturuuu.com as owner FIRST, then
--    remove any unreadable/disabled legacy member rows so the >=1 readable
--    member invariant holds at every instant.
-- 3. Preserve security@tuturuuu.com as an active shared mailbox without altering
--    its existing recipients or forwarding rules.
-- 4. Guard against any enabled catch-all mailbox having 0 active readable
--    members by ensuring phucvo@tuturuuu.com is an active reader if needed.

-- tuturuuu: reviewed(dynamic-sql-review): static idempotent data seed for marketing@, contact@, and security@ shared mailboxes with catch-all reader guard; no EXECUTE, no GRANT/REVOKE.
do $$
declare
  v_domain_id uuid;
  v_phuc_id uuid;
  v_marketing_id uuid;
  v_contact_id uuid;
  v_contact_prev_type text;
  v_contact_prev_status text;
  v_contact_prev_archived_at timestamptz;
  v_contact_prev_display_name text;
  v_contact_prev_sender_name text;
  v_contact_total_messages bigint := 0;
  v_contact_backlog_messages bigint := 0;
  v_contact_removed_count integer := 0;
  v_security_id uuid;
  v_catch_all record;
  v_catch_all_row_count integer := 0;
  v_readable_count integer;
begin
  -- Take advisory lock before any row locks to match mail_admin_operation lock order.
  perform pg_advisory_xact_lock(hashtextextended('employee-address-reservations', 0));

  -- Emit pre-seed read-only diagnostic counts (no message contents or sender addresses)
  -- so staging and production migration logs capture catch-all reader health and
  -- contact@ backlog counts even on non-prod environments where phucvo@ is absent.
  for v_catch_all in
    select
      d.domain,
      d.catch_all_enabled,
      mb.type as mailbox_type,
      mb.status as mailbox_status,
      count(mm.user_id)::integer as total_members,
      count(mm.user_id) filter (
        where mm.user_id is not null
          and mb.id is not null
          and private.mail_user_is_readable_for_domain(mm.user_id, mb.domain_id)
      )::integer as active_readable_members
    from private.mail_domains d
    left join private.mail_mailboxes mb on mb.id = d.catch_all_mailbox_id
    left join private.mail_mailbox_members mm on mm.mailbox_id = mb.id
    where d.catch_all_mailbox_id is not null
       or d.catch_all_enabled
    group by d.domain, d.catch_all_enabled, mb.type, mb.status
    order by d.domain
  loop
    v_catch_all_row_count := v_catch_all_row_count + 1;
    raise notice '[seed_shared_mailboxes] catch_all domain=% enabled=% target_type=% target_status=% total_members=% active_readable_members=%',
      v_catch_all.domain,
      v_catch_all.catch_all_enabled,
      coalesce(v_catch_all.mailbox_type, 'none'),
      coalesce(v_catch_all.mailbox_status, 'none'),
      v_catch_all.total_members,
      v_catch_all.active_readable_members;
  end loop;

  if v_catch_all_row_count = 0 then
    raise notice '[seed_shared_mailboxes] catch_all domains_configured=0';
  end if;

  select
    mb.id,
    coalesce(msg_stats.total_messages, 0),
    coalesce(msg_stats.backlog_messages, 0)
  into
    v_contact_id,
    v_contact_total_messages,
    v_contact_backlog_messages
  from private.mail_mailboxes mb
  left join lateral (
    with disabled_since as (
      select min(u.updated_at) as since_at
      from private.mail_mailbox_members mm
      join auth.users u on u.id = mm.user_id
      where mm.mailbox_id = mb.id
        and not private.mail_user_is_readable_for_domain(mm.user_id, mb.domain_id)
    )
    select
      count(*)::bigint as total_messages,
      count(*) filter (
        where ds.since_at is not null
          and m.created_at >= ds.since_at
      )::bigint as backlog_messages
    from private.mail_messages m
    cross join disabled_since ds
    where m.mailbox_id = mb.id
  ) msg_stats on true
  where lower(mb.address) = 'contact@tuturuuu.com'
  limit 1;

  raise notice '[seed_shared_mailboxes] contact_backlog mailbox_exists=% total_messages=% messages_since_owner_disabled=%',
    (v_contact_id is not null),
    coalesce(v_contact_total_messages, 0),
    coalesce(v_contact_backlog_messages, 0);

  v_contact_id := null;

  select id
  into v_domain_id
  from private.mail_domains
  where domain = 'tuturuuu.com'
    and canonical_domain_id is null
    and status = 'active';

  if v_domain_id is null then
    return;
  end if;

  select u.id
  into v_phuc_id
  from auth.users u
  join public.users p on p.id = u.id
  where lower(u.email) = 'phucvo@tuturuuu.com'
    and private.mail_user_is_readable_for_domain(u.id, v_domain_id)
  limit 1;

  if v_phuc_id is null then
    return;
  end if;

  -- 1. marketing@tuturuuu.com
  select id
  into v_marketing_id
  from private.mail_mailboxes
  where lower(address) = 'marketing@tuturuuu.com'
  for update;

  if v_marketing_id is null then
    insert into private.mail_mailboxes (
      address,
      type,
      status,
      domain_id,
      display_name,
      sender_name,
      created_by
    ) values (
      'marketing@tuturuuu.com',
      'shared',
      'active',
      v_domain_id,
      'Marketing',
      'Marketing',
      v_phuc_id
    )
    returning id into v_marketing_id;

    insert into private.mail_mailbox_members (
      mailbox_id,
      user_id,
      role,
      created_by
    ) values (
      v_marketing_id,
      v_phuc_id,
      'owner',
      v_phuc_id
    )
    on conflict (mailbox_id, user_id) do update
      set role = 'owner';

    insert into private.mail_mailbox_audit (
      mailbox_id,
      address,
      actor_user_id,
      target_user_id,
      action,
      new_role,
      metadata
    ) values (
      v_marketing_id,
      'marketing@tuturuuu.com',
      null,
      v_phuc_id,
      'mailbox_created',
      'owner',
      jsonb_build_object('source', 'seed_shared_mailboxes')
    );
  else
    insert into private.mail_mailbox_members (
      mailbox_id,
      user_id,
      role,
      created_by
    ) values (
      v_marketing_id,
      v_phuc_id,
      'owner',
      v_phuc_id
    )
    on conflict (mailbox_id, user_id) do update
      set role = 'owner';
  end if;

  -- 2. contact@tuturuuu.com (convert in place if existing, preserving history)
  select id, type, status, archived_at, display_name, sender_name
  into
    v_contact_id,
    v_contact_prev_type,
    v_contact_prev_status,
    v_contact_prev_archived_at,
    v_contact_prev_display_name,
    v_contact_prev_sender_name
  from private.mail_mailboxes
  where lower(address) = 'contact@tuturuuu.com'
  for update;

  if v_contact_id is null then
    insert into private.mail_mailboxes (
      address,
      type,
      status,
      domain_id,
      display_name,
      sender_name,
      created_by
    ) values (
      'contact@tuturuuu.com',
      'shared',
      'active',
      v_domain_id,
      'Contact',
      'Contact',
      v_phuc_id
    )
    returning id into v_contact_id;

    insert into private.mail_mailbox_members (
      mailbox_id,
      user_id,
      role,
      created_by
    ) values (
      v_contact_id,
      v_phuc_id,
      'owner',
      v_phuc_id
    )
    on conflict (mailbox_id, user_id) do update
      set role = 'owner';

    insert into private.mail_mailbox_audit (
      mailbox_id,
      address,
      actor_user_id,
      target_user_id,
      action,
      new_role,
      metadata
    ) values (
      v_contact_id,
      'contact@tuturuuu.com',
      null,
      v_phuc_id,
      'mailbox_created',
      'owner',
      jsonb_build_object('source', 'seed_shared_mailboxes')
    );
  else
    -- Add active owner FIRST so there is never an instant with 0 active readers.
    insert into private.mail_mailbox_members (
      mailbox_id,
      user_id,
      role,
      created_by
    ) values (
      v_contact_id,
      v_phuc_id,
      'owner',
      v_phuc_id
    )
    on conflict (mailbox_id, user_id) do update
      set role = 'owner';

    update private.mail_mailboxes
    set
      type = 'shared',
      status = 'active',
      archived_at = null,
      display_name = case when btrim(coalesce(display_name, '')) = '' then 'Contact' else display_name end,
      sender_name = case when btrim(coalesce(sender_name, '')) = '' then 'Contact' else sender_name end
    where id = v_contact_id;

    -- Remove any disabled/unreadable legacy member rows (e.g. legacy disabled
    -- contact@tuturuuu.com account) now that an active owner is attached,
    -- auditing each removal with its prior role for one-statement restore.
    with removed_members as (
      delete from private.mail_mailbox_members
      where mailbox_id = v_contact_id
        and user_id <> v_phuc_id
        and not private.mail_user_is_readable_for_domain(user_id, v_domain_id)
      returning user_id, role
    ),
    audited_removals as (
      insert into private.mail_mailbox_audit (
        mailbox_id,
        address,
        actor_user_id,
        target_user_id,
        action,
        previous_role,
        new_role,
        metadata
      )
      select
        v_contact_id,
        'contact@tuturuuu.com',
        null,
        rm.user_id,
        'member_removed',
        rm.role,
        null,
        jsonb_build_object(
          'previousMailboxType', v_contact_prev_type,
          'reason', 'unreadable_legacy_member_removed',
          'source', 'seed_shared_mailboxes'
        )
      from removed_members rm
      returning 1
    )
    select count(*)::integer into v_contact_removed_count from audited_removals;

    if v_contact_prev_type is distinct from 'shared' then
      insert into private.mail_mailbox_audit (
        mailbox_id,
        address,
        actor_user_id,
        target_user_id,
        action,
        new_role,
        metadata
      ) values (
        v_contact_id,
        'contact@tuturuuu.com',
        null,
        v_phuc_id,
        'mailbox_converted_shared',
        'owner',
        jsonb_build_object(
          'previousArchivedAt', v_contact_prev_archived_at,
          'previousDisplayName', v_contact_prev_display_name,
          'previousSenderName', v_contact_prev_sender_name,
          'previousStatus', v_contact_prev_status,
          'previousType', v_contact_prev_type,
          'removedUnreadableMemberCount', v_contact_removed_count,
          'source', 'seed_shared_mailboxes'
        )
      );
    end if;

    raise notice '[seed_shared_mailboxes] contact_converted previous_type=% removed_unreadable_members=%',
      coalesce(v_contact_prev_type, 'none'),
      v_contact_removed_count;
  end if;

  -- 3. security@tuturuuu.com: bring under shared model without changing
  -- existing recipients or forwarding rules.
  select id
  into v_security_id
  from private.mail_mailboxes
  where lower(address) = 'security@tuturuuu.com'
  for update;

  if v_security_id is null then
    insert into private.mail_mailboxes (
      address,
      type,
      status,
      domain_id,
      display_name,
      sender_name,
      created_by
    ) values (
      'security@tuturuuu.com',
      'shared',
      'active',
      v_domain_id,
      'Security',
      'Security',
      v_phuc_id
    )
    returning id into v_security_id;

    insert into private.mail_mailbox_members (
      mailbox_id,
      user_id,
      role,
      created_by
    ) values (
      v_security_id,
      v_phuc_id,
      'owner',
      v_phuc_id
    )
    on conflict (mailbox_id, user_id) do nothing;
  end if;

  -- 4. Defensive catch-all reader check: ensure every enabled catch-all
  -- destination has >= 1 active readable member. Only shared catch-all
  -- mailboxes are auto-remediated; an unreadable personal/employee catch-all
  -- target raises explicitly instead of adding a second owner.
  for v_catch_all in
    select distinct
      d.catch_all_mailbox_id as mailbox_id,
      mb.domain_id as domain_id,
      mb.type as mailbox_type
    from private.mail_domains d
    join private.mail_mailboxes mb on mb.id = d.catch_all_mailbox_id
    where d.catch_all_enabled
      and d.catch_all_mailbox_id is not null
  loop
    select count(*)::integer
    into v_readable_count
    from private.mail_mailbox_members mm
    where mm.mailbox_id = v_catch_all.mailbox_id
      and private.mail_user_is_readable_for_domain(mm.user_id, v_catch_all.domain_id);

    if v_readable_count < 1 then
      if v_catch_all.mailbox_type = 'shared' then
        insert into private.mail_mailbox_members (
          mailbox_id,
          user_id,
          role,
          created_by
        ) values (
          v_catch_all.mailbox_id,
          v_phuc_id,
          'owner',
          null
        )
        on conflict (mailbox_id, user_id) do update
          set role = 'owner';
      else
        raise exception 'Active catch-all personal mailbox % has 0 active readable members; reassign catch-all before applying migration', v_catch_all.mailbox_id
          using errcode = '23514';
      end if;
    end if;
  end loop;
end;
$$;
