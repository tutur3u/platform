-- One-shot data migration: restore one reviewed retained personal mailbox
-- through private.restore_retained_personal_mailbox, which no API role can call.
-- A project without the account or the mailbox, or one that already holds the
-- restoration receipt, is left unchanged. Any outcome other than an active
-- mailbox with its account as the only owner aborts the migration.
-- tuturuuu: reviewed(dynamic-sql-review): static one-shot data migration invoking private.restore_retained_personal_mailbox for two fixed UUID constants; no EXECUTE, no GRANT/REVOKE.
do $migration$
declare
  target_user constant uuid := '5e5a060e-d9e7-4f45-8472-e8315605821a';
  target_mailbox constant uuid := '8aa3569e-8e4f-480e-b975-40f87fb7b829';
begin
  if not exists (select 1 from auth.users where id = target_user)
    or not exists (select 1 from private.mail_mailboxes where id = target_mailbox) then
    raise notice 'Retained mailbox restoration skipped: account or mailbox is absent';
    return;
  end if;

  if exists (
    select 1 from private.mail_mailbox_restorations
    where user_id = target_user and mailbox_id = target_mailbox
  ) then
    raise notice 'Retained mailbox restoration skipped: already recorded';
    return;
  end if;

  perform private.restore_retained_personal_mailbox(target_user, target_mailbox);

  if not exists (
    select 1 from private.mail_mailbox_restorations
    where user_id = target_user and mailbox_id = target_mailbox
  ) or not exists (
    select 1 from private.mail_mailboxes
    where id = target_mailbox and status = 'active' and created_by = target_user
  ) or (
    select array_agg(user_id) from private.mail_mailbox_members
    where mailbox_id = target_mailbox and role = 'owner'
  ) is distinct from array[target_user] then
    raise exception 'Retained mailbox restoration failed its post-conditions';
  end if;
end;
$migration$;
