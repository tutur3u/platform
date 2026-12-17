-- People an owner can add to a shared mailbox.
--
-- Read only. Membership rules stay in upsert_mailbox_member_audited and
-- remove_mailbox_member_audited; this function grants no access to a mailbox.
-- It returns rows only when the actor currently owns the active shared mailbox,
-- is eligible to read mail on its domain and is a full member of the root
-- workspace, whose full members it lists. Guests neither list people nor are
-- listed. Any other actor gets an empty result.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Candidates are full root workspace members eligible for the mailbox's domain who
-- are not members yet. The query matches email, display name or full name as a
-- plain, case-insensitive substring.
create function private.list_mailbox_member_candidates(
  p_actor_id uuid,
  p_mailbox_id uuid,
  p_query text default null,
  p_limit integer default 20
)
returns table (
  user_id uuid,
  email text,
  display_name text,
  avatar_url text
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  with params as (
    select
      lower(btrim(left(coalesce(p_query, ''), 120))) as q,
      least(greatest(coalesce(p_limit, 20), 1), 50) as lim
  ),
  target as (
    select mb.id, mb.domain_id
    from private.mail_mailboxes mb
    join private.mail_mailbox_members actor
      on actor.mailbox_id = mb.id
      and actor.user_id = p_actor_id
      and actor.role = 'owner'
    join public.workspace_members actor_member
      on actor_member.ws_id = '00000000-0000-0000-0000-000000000000'
      and actor_member.user_id = p_actor_id
      and actor_member.type = 'MEMBER'
    where mb.id = p_mailbox_id
      and mb.type = 'shared'
      and mb.status = 'active'
      and private.mail_user_is_readable_for_domain(p_actor_id, mb.domain_id)
  )
  select
    u.id as user_id,
    lower(u.email) as email,
    coalesce(
      nullif(btrim(pd.full_name), ''),
      nullif(btrim(p.display_name), ''),
      ''
    ) as display_name,
    p.avatar_url
  from target t
  cross join params
  join public.workspace_members wm
    on wm.ws_id = '00000000-0000-0000-0000-000000000000'
    and wm.type = 'MEMBER'
  join auth.users u on u.id = wm.user_id
  join public.users p on p.id = u.id
  left join public.user_private_details pd on pd.user_id = u.id
  where private.mail_user_is_readable_for_domain(u.id, t.domain_id)
    and not exists (
      select 1
      from private.mail_mailbox_members mm
      where mm.mailbox_id = t.id
        and mm.user_id = u.id
    )
    and (
      params.q = ''
      or position(params.q in lower(u.email)) > 0
      or position(params.q in lower(coalesce(p.display_name, ''))) > 0
      or position(params.q in lower(coalesce(pd.full_name, ''))) > 0
    )
  order by 3, 2
  limit (select lim from params);
$$;

revoke all on function private.list_mailbox_member_candidates(uuid, uuid, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.list_mailbox_member_candidates(uuid, uuid, text, integer)
  to service_role;

COMMIT;
