-- Rollback proof for 20261229100040_task_notification_names.sql.
-- verify-database-contracts.mjs task-board runs it on a disposable local stack
-- after the rollback and before it applies the migration again.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

select ok(
  to_regprocedure('private.task_actor_display_name(uuid,uuid,uuid)') is null,
  'rollback removes the name function');

-- The checksums are those of the function bodies before the migration.
select is(
  (select md5(prosrc) from pg_proc where oid = signature::regprocedure),
  checksum, 'rollback restores ' || split_part(signature, '(', 1))
from (values
  ('public.update_task_with_relations_legacy_20260321(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid,boolean)',
    '92097b81c6b1c9089ad2a1c9fb88c405'),
  ('public.add_task_label_with_actor(uuid,uuid,uuid)',
    'af69563aa405169a2bc97e2f31a88698'),
  ('public.link_task_project_with_actor(uuid,uuid,uuid)',
    '5d91b9eaefab01d75aa2d645416ad107'),
  ('public.get_task_history(uuid,uuid,integer,integer,text,text)',
    '54d7a36cb04b215c23e8c1fe57e206c7'),
  ('public.get_workspace_task_history(uuid,integer,integer,text,text,uuid,text,timestamptz,timestamptz)',
    'd68aa32c75a50cb212dc5b7a058967de')
) as expected (signature, checksum);

select * from finish();
rollback;
