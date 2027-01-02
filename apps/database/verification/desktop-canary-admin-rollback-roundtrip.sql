begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);
select is(to_regclass('private.canary_policy'),null,'the policy is gone');
select is(to_regprocedure('private.canary_access_v2(uuid,text)'),null,'a newer server cannot authorize');
select ok(has_function_privilege('service_role','private.canary_access(uuid)','execute'),'legacy access restored');
select * from finish();
rollback;
