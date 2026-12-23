-- Account recovery keeps two more kinds of events: a refused override and a
-- replaced password. The ten existing kinds stay, so every stored event fits.
-- Apply this before the apps that write the new kinds.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table private.auth_recovery_events
  drop constraint auth_recovery_events_type_check,
  add constraint auth_recovery_events_type_check check (
    event_type in (
      'override_created',
      'override_refused',
      'override_revoked',
      'normal_login_bypass_used',
      'password_replaced',
      'recovery_email_sent',
      'recovery_email_send_failed',
      'recovery_token_consumed',
      'recovery_code_consumed',
      'recovery_token_rejected',
      'supabase_user_created',
      'supabase_user_unbanned'
    )
  );
