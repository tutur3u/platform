begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

create temporary table docs_pilot_fixture as
select gen_random_uuid() as document, gen_random_uuid() as workspace, gen_random_uuid() as creator;

insert into public.users (id) select creator from docs_pilot_fixture;
insert into public.workspaces (id, name, personal, creator_id)
select workspace, 'Docs realtime fixture', false, creator from docs_pilot_fixture;

insert into public.workspace_documents (id, ws_id, name, content)
select document, workspace, 'Docs realtime fixture', '{"type":"doc","content":[]}'
from docs_pilot_fixture;

select throws_ok(
  (select format('select private.docs_realtime_claim(%L, %L, %L, %L, now() + interval ''1 hour'')',
    workspace, document, '{"type":"doc"}', 'AA==') from docs_pilot_fixture),
  '40001', 'Seed revision changed', 'claim compares existing content under the row lock'
);

select ok(not has_function_privilege('authenticated',
  'private.docs_realtime_stop(uuid,uuid,uuid,integer,text,jsonb)', 'EXECUTE'), 'SQL stop is service-only');
select ok(not has_function_privilege('authenticated',
  'private.docs_realtime_publish(uuid,uuid,uuid,integer,text,jsonb)', 'EXECUTE'), 'SQL publish is service-only');

create temporary table docs_pilot_epoch as
select (private.docs_realtime_claim(workspace, document,
  '{"type":"doc","content":[]}', 'AA==', now() + interval '1 hour')->>'epoch')::uuid as epoch
from docs_pilot_fixture;

select throws_ok(
  (select format('update public.workspace_documents set content = null where id = %L', document)
   from docs_pilot_fixture),
  'TD001', 'Live document content is owned by its room', 'direct stale content edits fail'
);
select lives_ok(
  (select format('update public.workspace_documents set name = %L where id = %L', 'Title', document)
   from docs_pilot_fixture),
  'standalone metadata edits remain available'
);
select throws_ok(
  (select format('delete from public.workspace_documents where id = %L', document)
   from docs_pilot_fixture),
  'TD001', 'Live document content is owned by its room', 'deletion cannot drop acknowledged edits'
);

create temporary table docs_pilot_scope as
select * from docs_pilot_fixture cross join docs_pilot_epoch;
grant select on docs_pilot_scope to service_role;
set local role service_role;
select ok(
  (select private.docs_realtime_stop(workspace, document, epoch) from docs_pilot_scope),
  'service can fence a room'
);
select throws_ok(
  (select format('select private.docs_realtime_publish(%L, %L, %L, 1, %L, %L)',
     workspace, document, epoch, repeat('a',64), '{"type":"doc"}') from docs_pilot_scope),
  '40001', 'Stale room checkpoint', 'the commit-time fence rejects the stopped epoch'
);
select ok(
  (select private.docs_realtime_stop(workspace, document, epoch, 0, repeat('a',64), '{"type":"doc"}') from docs_pilot_scope),
  'stopped room recovers to the persisted document'
);
select ok(
  (select not private.docs_realtime_available(document) from docs_pilot_scope),
  'recovered document stays in REST mode'
);
reset role;
select lives_ok(
  (select format('update public.workspace_documents set content = null where id = %L', document)
    from docs_pilot_fixture),
  'REST content writes resume after recovery'
);

select * from finish();
rollback;
