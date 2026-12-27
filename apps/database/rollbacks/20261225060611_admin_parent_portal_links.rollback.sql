-- Restore the read-only Admin build first. Preserve bindings, versions, pins
-- and audit. Refuse to change an already opened production partner.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';
lock table private.parent_portal_partners in share row exclusive mode;
do $$
begin
  if exists (select from private.parent_portal_partners where partner = 'easy' and (enabled or push_enabled)) then
    raise exception 'production_partner_active' using errcode = '55000';
  end if;
  if exists (select from private.parent_portal_partners where partner = 'easy-test' and (enabled or push_enabled)) then
    raise exception 'disable_staging_in_admin_first' using errcode = '55000';
  end if;
end;
$$;
drop function if exists public.admin_set_parent_portal_link(text,text,uuid,uuid);
drop function if exists public.admin_parent_portal_links();
drop function if exists private.parent_portal_admin_revision(text);
drop function if exists private.parent_portal_admin_dependents(text);
drop function if exists private.parent_portal_admin_actor();
commit;
