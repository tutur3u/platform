-- Disposable rehearsal only. Disable and drain consumers first. A service
-- rollback retains the schema and cleanup job so no reports or records are lost.
begin;
set local lock_timeout = '5s';
lock table auth.users in share row exclusive mode;
drop trigger canary_account_email on auth.users;
drop trigger canary_account_delete on auth.users;
drop trigger canary_account_disable on auth.users;
drop trigger canary_track_invitations on private.canary_invitations;
drop trigger canary_track_blocks on private.canary_blocks;
-- Preserve both the original and current staff address on the old schema.
-- For outside accounts it can only deny access by ending the invitation.
lock table private.canary_invitations, private.canary_blocks in share row exclusive mode;
update private.canary_invitations i set ended_at=clock_timestamp()
where ended_at is null and exists (select from private.canary_rules r
  where r.rule='blocked' and (r.email=i.email or r.subject=i.user_id or exists (
    select from private.canary_links where rule_id=r.id and account=i.user_id)));
insert into private.canary_blocks(id,email,blocked_at)
select id,email,since from private.canary_rules where rule='blocked'
  and email ~ '^[^@[:space:]]+@tuturuuu[.]com$'
on conflict(id) do update set lifted_at=null;
with aliases as (
  insert into private.canary_blocks(id,email,blocked_at)
  select gen_random_uuid(),lower(u.email),clock_timestamp()
    from private.canary_rules r join auth.users u on u.id=r.subject
      or private.canary_denial_key(r.email)=private.canary_denial_key(u.email)
      or exists (select from private.canary_links where rule_id=r.id and account=u.id)
    where r.rule='blocked' and lower(u.email) ~ '^[^@[:space:]]+@tuturuuu[.]com$'
  on conflict(email) where lifted_at is null do nothing returning id
)
insert into private.canary_used_ids select id from aliases;
delete from private.canary_blocks where email !~ '^[^@[:space:]]+@tuturuuu[.]com$';
alter table private.canary_blocks drop constraint canary_blocks_email_check,
  add constraint canary_blocks_email_check check (
    email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@tuturuuu[.]com$');
drop index private.canary_invitation_address, private.canary_lifted_address;
drop function private.canary_cleanup(integer);
drop function private.canary_install_list(uuid,text,uuid);
drop function private.canary_report(uuid,uuid,text,text,bigint);
drop function private.canary_record(uuid,timestamptz,uuid);
drop function private.canary_admin_list(uuid,timestamptz,uuid);
drop function private.canary_change(uuid,jsonb,timestamptz,text);
drop function private.canary_leave(uuid,uuid);
drop function private.canary_accept(uuid,uuid);
drop function private.canary_access(uuid);
drop function private.canary_access_v2(uuid,text);
drop function private.canary_erase_account();
drop function private.canary_track();
drop function private.canary_redact(uuid,text);
drop function private.canary_log(uuid,text,uuid,text,text,text,uuid);
drop function private.canary_require_manager(uuid);
drop function private.canary_decision(uuid,text);
drop function private.canary_staff(uuid,text);
alter function private.canary_original_access(uuid) rename to canary_access;
-- tuturuuu: reviewed(function-grant): private.canary_access(uuid) review=canary-access
grant execute on function private.canary_access(uuid) to service_role;
alter function private.canary_original_accept(uuid,uuid) rename to canary_accept;
-- tuturuuu: reviewed(function-grant): private.canary_accept(uuid,uuid) review=canary-access
grant execute on function private.canary_accept(uuid,uuid) to service_role;
alter function private.canary_original_leave(uuid,uuid) rename to canary_leave;
-- tuturuuu: reviewed(function-grant): private.canary_leave(uuid,uuid) review=canary-access
grant execute on function private.canary_leave(uuid,uuid) to service_role;
alter function private.canary_original_cleanup(integer) rename to canary_cleanup;
-- tuturuuu: reviewed(function-grant): private.canary_cleanup(integer) review=canary-access
grant execute on function private.canary_cleanup(integer) to service_role;
alter function private.canary_original_manager(uuid) rename to canary_require_manager;
drop table private.canary_links, private.canary_rules, private.canary_events, private.canary_policy,
  private.canary_receipts, private.canary_installs, private.canary_report_limits,
  private.canary_withdrawals;
drop function private.canary_denial_key(text);
commit;
