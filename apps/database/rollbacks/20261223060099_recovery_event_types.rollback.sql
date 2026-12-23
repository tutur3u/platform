-- Reverses apps/database/supabase/migrations/20261223060099_recovery_event_types.sql.
-- Rarely needed: earlier versions of the apps also work with the longer list.
-- Stored events of the two new kinds stay, so the check is not valid for them.
-- Until they are gone, a recovery override that such an event names cannot be
-- deleted, because that changes the event.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

alter table private.auth_recovery_events
  drop constraint auth_recovery_events_type_check,
  add constraint auth_recovery_events_type_check check (
    event_type in (
      'override_created',
      'override_revoked',
      'normal_login_bypass_used',
      'recovery_email_sent',
      'recovery_email_send_failed',
      'recovery_token_consumed',
      'recovery_code_consumed',
      'recovery_token_rejected',
      'supabase_user_created',
      'supabase_user_unbanned'
    )
  ) not valid;
COMMIT;
