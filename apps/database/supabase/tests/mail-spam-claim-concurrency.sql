\ir helpers/local-dblink.inc
-- Two real sessions compete for the last call of the day. The second waits for
-- the first to commit and is then refused.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set local search_path = public, extensions;
select plan(5);

create temporary table claim_limit as
select coalesce((
  select calls from private.mail_spam_classifier_usage
  where day = (now() at time zone 'utc')::date
), 0) + 1 as value;

select is(dblink_connect('claim_a', pg_temp.fixture_dblink_connstr())
  || dblink_connect('claim_b', pg_temp.fixture_dblink_connstr()),
  'OKOK', 'two sessions are open');
do $$
begin
  perform dblink_exec('claim_a', 'set statement_timeout = ''10s''');
  perform dblink_exec('claim_b', 'set statement_timeout = ''10s''');
  perform dblink_exec('claim_a', 'begin');
end;
$$;
select is((
  select allowed from dblink('claim_a', format(
    'select private.claim_mail_spam_classifier_call(%s)', (select value from claim_limit)
  )) as claim(allowed boolean)
), true, 'the first session takes the last call');
do $$
begin
  perform dblink_send_query('claim_b', format(
    'select private.claim_mail_spam_classifier_call(%s)', (select value from claim_limit)
  ));
  perform pg_sleep(0.5);
end;
$$;
select is(dblink_is_busy('claim_b'), 1, 'the second session waits for the first');
do $$ begin perform dblink_exec('claim_a', 'commit'); end; $$;
select is((
  select allowed from dblink_get_result('claim_b') as claim(allowed boolean)
), false, 'the second session is refused');
select is((
  select calls from private.mail_spam_classifier_usage
  where day = (now() at time zone 'utc')::date
), (select value from claim_limit), 'the count stops at the limit');

do $$
begin
  perform dblink_exec('claim_a',
    'update private.mail_spam_classifier_usage set calls = calls - 1
     where day = (now() at time zone ''utc'')::date');
  perform dblink_disconnect('claim_a');
  perform dblink_disconnect('claim_b');
end;
$$;

select * from finish();
rollback;
