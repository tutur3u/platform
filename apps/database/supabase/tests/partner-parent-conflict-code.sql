-- The error code of an outdated parent portal preview. The other
-- partner-parent tests check the refusals themselves. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

select is_empty($$
  select p.oid::regprocedure from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('private', 'public') and p.proname ~ 'parent_portal'
    and p.prosrc ~* '40001|serialization_failure'
$$, 'no parent portal function reports a conflict as a failed serialization');
select results_eq($$
  select p.proname::text collate "default",
    regexp_count(p.prosrc, 'parent_portal_preview_stale'' using errcode = ''PT409''')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.prosrc like '%parent_portal_preview_stale%'
  order by p.proname collate "C"
$$, $$ values
  ('parent_portal_publish_reviewed', 4),
  ('staff_parent_portal_publish_with_details', 1),
  ('staff_parent_portal_share_comment', 1),
  ('staff_parent_portal_undo_release', 1)
$$, 'every refusal of an outdated preview has the conflict code');
select ok(
  has_function_privilege('service_role', 'private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean)', 'execute')
  and has_function_privilege('service_role', 'private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text)', 'execute')
  and not has_function_privilege('service_role', 'private.parent_portal_publish_reviewed(text,uuid,uuid,uuid,jsonb)', 'execute'),
  'the servers call the two staff functions, never the inner one');
select is_empty($$
  select r.name, f.name
  from (values ('anon'), ('authenticated')) r(name)
  cross join (values
    ('private.parent_portal_publish_reviewed(text,uuid,uuid,uuid,jsonb)'),
    ('private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean)'),
    ('private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text)')
  ) f(name)
  where has_function_privilege(r.name, f.name, 'execute')
$$, 'browsers call none of them');
select * from finish();
rollback;
