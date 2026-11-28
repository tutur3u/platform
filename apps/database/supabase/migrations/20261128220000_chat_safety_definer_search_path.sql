-- Chat safety SECURITY DEFINER routines resolve names with pg_catalog first and
-- pg_temp last, so a same-named object in a caller-writable schema can never
-- shadow a built-in. The CREATE statements in 20261128170000, 20261128170500
-- and 20261128172000 pin the same path; this keeps any database that applied
-- an earlier revision of those routines on the same path. Grants, ownership
-- and bodies are unchanged.

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_users_blocked(uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_can_invite_user(uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_direct_conversation_blocked(uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_guard_blocked_direct_message() set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_guard_blocked_direct_reaction() set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_guard_blocked_direct_member() set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_guard_blocked_friend_request() set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_users_can_meet(uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_block_user(uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_unblock_user(uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_list_blocker_user_ids(uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_list_blocked_users(uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_conversation_json(uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.external_chat_conversation_json(uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_submit_content_report(uuid, uuid, text, uuid, uuid, uuid, uuid, text, text) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_list_content_reports(uuid, text, integer) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_review_content_report(uuid, uuid, text, text) set search_path = pg_catalog, private, public, pg_temp;

-- tuturuuu: reviewed(alter-routine-review): chat safety definer search_path pins pg_catalog first and pg_temp last; body and grants unchanged
alter function private.chat_list_shared_content(uuid, uuid, uuid) set search_path = pg_catalog, private, public, pg_temp;
