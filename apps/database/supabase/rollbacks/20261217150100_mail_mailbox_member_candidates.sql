-- Roll back 20261217150100_mail_mailbox_member_candidates.
--
-- Drops the read-only candidate list. No data changes. The app tolerates the
-- missing function: the member picker offers no people and still adds an exact
-- email address.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

drop function if exists
  private.list_mailbox_member_candidates(uuid, uuid, text, integer);

commit;
