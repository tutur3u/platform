-- Pause the hourly job that permanently deletes tasks and boards from the
-- trash. Its schedule and command stay as they are, and nothing is deleted.
-- Rollback: apps/database/rollbacks/20261228080000_pause_trash_cleanup_job.rollback.sql

begin;
set local lock_timeout = '5s';
set local statement_timeout = '20s';

-- tuturuuu: reviewed(dynamic-sql-review): static SQL that switches one existing cron job to not active; no EXECUTE, no GRANT or REVOKE.
do $$
declare
  cleanup_job_id bigint;
begin
  -- STRICT: no job, or more than one, with this command stops the migration.
  select jobid
  into strict cleanup_job_id
  from cron.job
  where command = 'SELECT hard_delete_soft_deleted_items();';

  if (
    select count(*)
    from cron.job
    where command ilike '%hard_delete_soft_deleted_items%'
  ) <> 1 then
    raise exception 'Another job also runs the trash clean-up';
  end if;

  perform cron.alter_job(job_id := cleanup_job_id, active := false);

  if not exists (
    select 1
    from cron.job
    where jobid = cleanup_job_id
      and not active
  ) then
    raise exception 'The trash clean-up job is still active';
  end if;
end;
$$;

commit;
