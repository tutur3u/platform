-- Disposable rehearsal only. Disable and drain consumers first. A service
-- rollback retains the schema and cleanup job so no reports or records are lost.
set local lock_timeout = '5s';
drop trigger canary_account_delete on auth.users;
drop trigger canary_account_disable on auth.users;
drop trigger canary_track_invitations on private.canary_invitations;
drop trigger canary_track_blocks on private.canary_blocks;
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
drop function private.canary_redact(uuid);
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
drop table private.canary_rules, private.canary_events, private.canary_policy,
  private.canary_receipts, private.canary_installs, private.canary_report_limits;
