-- Turn the hourly trash clean-up job on again, with the schedule and command it
-- already has. The next run can permanently delete everything that has been in
-- the trash for more than 30 days, so count those tasks and boards first.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '20s';

-- tuturuuu: reviewed(dynamic-sql-review): static SQL that switches one existing cron job to active; no EXECUTE, no GRANT or REVOKE.
do $$
declare
  cleanup_job_id bigint;
begin
  select jobid
  into strict cleanup_job_id
  from cron.job
  where command = 'SELECT hard_delete_soft_deleted_items();';

  perform cron.alter_job(job_id := cleanup_job_id, active := true);

  if not exists (
    select 1
    from cron.job
    where jobid = cleanup_job_id
      and active
  ) then
    raise exception 'The trash clean-up job is still paused';
  end if;
end;
$$;

commit;
