-- Removes Canary access again. Everybody loses it, and the addresses are deleted.
-- Switch DESKTOP_CANARY_ACCESS_ENABLED and the cleanup job off first.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';
drop function private.canary_cleanup(integer);
drop function private.canary_leave(uuid, uuid);
drop function private.canary_accept(uuid, uuid);
drop function private.canary_my_invitation(uuid);
drop function private.canary_access(uuid);
drop function private.canary_unblock(uuid, uuid);
drop function private.canary_block(uuid, uuid, text);
drop function private.canary_list(uuid, timestamptz, uuid);
drop function private.canary_forget(uuid, uuid);
drop function private.canary_end(uuid, uuid);
drop function private.canary_invite(uuid, uuid, text, timestamptz);
drop function private.canary_use_id(uuid);
drop function private.canary_address(uuid);
drop function private.canary_invitation_view(private.canary_invitations, timestamptz);
drop function private.canary_require_manager(uuid);
drop function private.canary_is_manager(uuid);
drop table private.canary_blocks, private.canary_invitations,
  private.canary_used_ids;
commit;
