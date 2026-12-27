-- Rollback: apps/database/rollbacks/20261225060611_admin_parent_portal_links.rollback.sql
-- Only the two reviewed targets are selectable. This migration binds neither.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create table if not exists private.parent_portal_admin_targets (
  partner text primary key check (partner in ('easy', 'easy-test')),
  ws_id uuid unique,
  generation uuid not null default gen_random_uuid()
);
create table if not exists private.parent_portal_admin_audit (
  version uuid primary key,
  partner text not null check (partner in ('easy', 'easy-test')),
  actor uuid not null,
  occurred_at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('bind', 'enable', 'disable')),
  old_ws_id uuid,
  ws_id uuid not null,
  old_enabled boolean,
  old_push_enabled boolean,
  enabled boolean not null
);
alter table private.parent_portal_admin_targets enable row level security;
alter table private.parent_portal_admin_audit enable row level security;
revoke all on table private.parent_portal_admin_targets, private.parent_portal_admin_audit
  from public, anon, authenticated, service_role;

-- Resolve once, without putting workspace identifiers in application code.
-- Changing either target requires a reviewed migration. Never auto-bind.
with pins(partner, digest) as (values
  ('easy', 'd2ed2d5bb8f94f099ba7167cac02018858573eac129ba71f42aec33eb5eca21a'),
  ('easy-test', 'fdf75b1c7efb49ad89d7f08fe530dd6188dda14011bc92dbeb68daa8ae4f04a7')
)
insert into private.parent_portal_admin_targets(partner, ws_id)
select pins.partner, w.id from pins
left join public.workspaces w on encode(sha256(convert_to(w.id::text, 'UTF8')), 'hex') = pins.digest
on conflict (partner) do nothing;

-- Include the existing tuple identity so an external update also invalidates
-- a pending save. No trigger or column on the live partners table is needed.
-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_admin_revision(p_partner text)
returns uuid language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select left(encode(sha256(convert_to(concat_ws('/', t.generation, t.ws_id,
      p.partner, p.ws_id, p.enabled, p.push_enabled, p.xmin, p.ctid), 'UTF8')), 'hex'), 32)::uuid
    from private.parent_portal_partners p
    join private.parent_portal_admin_targets t using (partner)
    where p.partner = p_partner
  ), '00000000-0000-0000-0000-000000000000'::uuid)
$$;
revoke all on function private.parent_portal_admin_revision(text) from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_admin_actor()
returns uuid language plpgsql security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  actor_id constant uuid := auth.uid();
  root_id constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if actor_id is null or auth.role() is distinct from 'authenticated'
     or auth.jwt() ->> 'client_id' is not null
     or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
     or not exists (select from auth.users u where u.id = actor_id and u.deleted_at is null
       and u.is_anonymous is false and (u.banned_until is null or u.banned_until <= clock_timestamp()))
     or exists (select from public.user_suspensions s where s.user_id = actor_id
       and s.lifted_at is null and (s.expires_at is null or s.expires_at > clock_timestamp()))
     or not exists (select from public.workspace_members m where m.ws_id = root_id
       and m.user_id = actor_id and m.type = 'MEMBER')
     or public.has_workspace_permission(root_id, actor_id, 'manage_workspace_roles') is not true
     or public.has_workspace_permission(root_id, actor_id, 'view_infrastructure') is not true then
    raise exception 'admin_access_required' using errcode = '42501';
  end if;
  perform private.assert_cross_app_live_session(actor_id);
  return actor_id;
exception when invalid_authorization_specification then
  raise exception 'admin_session_required' using errcode = '42501';
end;
$$;
revoke all on function private.parent_portal_admin_actor() from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_admin_dependents(p_partner text)
returns boolean language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select exists (select from private.parent_portal_verifications where partner = p_partner)
      or exists (select from private.parent_portal_announcements where partner = p_partner)
      or exists (select from private.parent_portal_notices where partner = p_partner)
      or exists (select from private.parent_portal_devices where partner = p_partner)
$$;
revoke all on function private.parent_portal_admin_dependents(text) from public, anon, authenticated, service_role;

create or replace function public.admin_parent_portal_links()
returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
begin
  perform private.parent_portal_admin_actor();
  return jsonb_build_object(
    'links', (select jsonb_agg(jsonb_build_object(
      'partner', t.partner, 'allowed_ws_id', w.id, 'allowed_ws_name', w.name,
      'ws_id', p.ws_id, 'enabled', coalesce(p.enabled, false),
      'push_enabled', coalesce(p.push_enabled, false),
      'version', private.parent_portal_admin_revision(t.partner),
      'has_dependents', private.parent_portal_admin_dependents(t.partner)
    ) order by t.partner)
    from private.parent_portal_admin_targets t
    left join public.workspaces w on w.id = t.ws_id and w.personal is false and w.deleted is false
    left join private.parent_portal_partners p on p.partner = t.partner),
    'audit', coalesce((select jsonb_agg(to_jsonb(a) order by a.occurred_at desc, a.version)
      from (select partner, action, actor, occurred_at, old_ws_id, ws_id, enabled, version
        from private.parent_portal_admin_audit order by occurred_at desc, version limit 20) a), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_parent_portal_links() from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.admin_parent_portal_links() review=root-member-both-permissions-live-session
grant execute on function public.admin_parent_portal_links() to authenticated;

create or replace function public.admin_set_parent_portal_link(
  p_partner text, p_action text, p_ws_id uuid, p_version uuid
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '2s'
as $$
declare
  actor_id uuid;
  target_id uuid;
  prior private.parent_portal_partners%rowtype;
  updated private.parent_portal_partners%rowtype;
begin
  actor_id := private.parent_portal_admin_actor();
  if p_partner is null or p_partner not in ('easy', 'easy-test') or p_ws_id is null
     or p_version is null or p_action is null or p_action not in ('bind', 'enable', 'disable') then
    raise exception 'invalid_link_request' using errcode = '22023';
  end if;
  if p_partner = 'easy' and p_action = 'enable' then
    raise exception 'production_activation_closed' using errcode = '42501';
  end if;

  -- Serialize missing rows too. FOR UPDATE also conflicts with child FK checks.
  select ws_id into target_id from private.parent_portal_admin_targets where partner = p_partner for update;
  select * into prior from private.parent_portal_partners where partner = p_partner for update;
  if p_version is distinct from private.parent_portal_admin_revision(p_partner)
     or (p_action <> 'bind' and prior.ws_id is distinct from p_ws_id) then
    raise exception 'link_changed' using errcode = 'PT409';
  end if;
  if p_action <> 'disable' then
    if p_ws_id is distinct from target_id then
      raise exception 'unapproved_target' using errcode = '42501';
    end if;
    perform 1 from public.workspaces where id = target_id and personal is false and deleted is false for share;
    if not found or exists (select from private.parent_portal_partners
        where ws_id = target_id and partner <> p_partner) then
      raise exception 'target_unavailable' using errcode = 'PT409';
    end if;
  end if;
  if p_action = 'bind' then
    if prior.enabled or prior.push_enabled or prior.ws_id = target_id
       or private.parent_portal_admin_dependents(p_partner) then
      raise exception 'link_in_use' using errcode = 'PT409';
    end if;
    if prior.partner is null then
      insert into private.parent_portal_partners(partner, ws_id, enabled, push_enabled)
        values (p_partner, target_id, false, false) returning * into updated;
    else
      update private.parent_portal_partners set ws_id = target_id, enabled = false, push_enabled = false
        where partner = p_partner returning * into updated;
    end if;
  else
    update private.parent_portal_partners set enabled = (p_action = 'enable'), push_enabled = false
      where partner = p_partner returning * into updated;
    if p_action = 'enable' and private.parent_portal_partner_state(p_partner, p_ws_id) is distinct from 'ready' then
      raise exception 'education_required' using errcode = 'PT409';
    end if;
  end if;
  update private.parent_portal_admin_targets set generation = gen_random_uuid() where partner = p_partner;
  insert into private.parent_portal_admin_audit(version, partner, actor, action, old_ws_id, ws_id,
    old_enabled, old_push_enabled, enabled)
  values (private.parent_portal_admin_revision(p_partner), p_partner, actor_id, p_action, prior.ws_id, updated.ws_id,
    prior.enabled, prior.push_enabled, updated.enabled);
  return public.admin_parent_portal_links();
end;
$$;
revoke all on function public.admin_set_parent_portal_link(text,text,uuid,uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.admin_set_parent_portal_link(text,text,uuid,uuid) review=root-member-both-permissions-live-session
grant execute on function public.admin_set_parent_portal_link(text,text,uuid,uuid) to authenticated;
commit;
