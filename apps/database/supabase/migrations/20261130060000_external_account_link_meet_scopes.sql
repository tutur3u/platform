begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table private.external_account_links
  drop constraint external_account_links_scopes_check,
  add constraint external_account_links_scopes_check
  check (
    scopes <@ array[
      'upskii:assessments:read',
      'upskii:classes:read',
      'upskii:lessons:read',
      'upskii:meet:join',
      'upskii:meet:start',
      'upskii:meet:submit',
      'upskii:meet:approve'
    ]::text[]
  );

commit;
