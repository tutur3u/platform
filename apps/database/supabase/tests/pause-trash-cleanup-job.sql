begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

select is(
  (select count(*) from cron.job where command ilike '%hard_delete_soft_deleted_items%'),
  1::bigint,
  'one job runs the trash clean-up'
);
select is(
  (select active from cron.job where command = 'SELECT hard_delete_soft_deleted_items();'),
  false,
  'the trash clean-up job is paused'
);
select is(
  (select jobname || ' ' || schedule from cron.job where command = 'SELECT hard_delete_soft_deleted_items();'),
  'hard-delete-soft-deleted-items 5 * * * *',
  'its name and schedule are kept'
);
select ok(
  (select active from cron.job where jobname = 'normalize-task-sort-keys'),
  'another hourly job stays active'
);

select * from finish();
rollback;
