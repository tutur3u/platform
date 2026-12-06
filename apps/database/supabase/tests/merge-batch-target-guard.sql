begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Batched merge entry points and helpers must refuse a target outside the merge
-- workspace, a NULL target and a self-merge with one 42501 'Invalid merge target',
-- before the "source already deleted" early return and before any write.
create function pg_temp.mbt_id(n integer) returns uuid language sql immutable as $$
  select ('00009206-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.guarded() returns table(fn text, sig regprocedure, early_return text, first_write text)
language sql as $$
  values
    ('phase1b_batch', 'public.merge_workspace_users_phase1b_batch(uuid,uuid,uuid,integer)'::regprocedure,
      'Source user already deleted', 'public.merge_workspace_users_batch_update('),
    ('phase1c_batch', 'public.merge_workspace_users_phase1c_batch(uuid,uuid,uuid,integer)'::regprocedure,
      'Source user already deleted', 'public.merge_workspace_users_batch_update('),
    ('phase1d_batch', 'public.merge_workspace_users_phase1d_batch(uuid,uuid,uuid,integer)'::regprocedure,
      'Source user already deleted', 'public.merge_workspace_users_batch_update('),
    ('batch_update', 'public.merge_workspace_users_batch_update(uuid,uuid,uuid,text,text,integer)'::regprocedure,
      'Source user already deleted', 'EXECUTE format('),
    ('table_batch', 'public.merge_workspace_users_table_batch(uuid,uuid,uuid,text,text,integer)'::regprocedure,
      'Source user already deleted', 'EXECUTE format(')
$$;
-- Every (schema, table) the batched phases 1b-1d write; a digest of each whole table.
create function pg_temp.graph_tables() returns setof text language sql as $$
  values ('public.workspace_user_status_changes'), ('private.external_user_monthly_report_logs'),
    ('private.external_user_monthly_reports'), ('public.user_feedbacks'), ('public.workspace_products'),
    ('private.workspace_promotions'), ('private.healthcare_checkups'), ('public.guest_users_lead_generation'),
    ('public.sent_emails'), ('private.user_group_post_logs'), ('private.user_group_posts'),
    ('private.payroll_run_items'), ('public.workforce_contracts'), ('public.user_indicators')
$$;
create function pg_temp.table_digest(tbl text) returns text language plpgsql as $$
declare result text;
begin
  execute format('select coalesce(md5(string_agg(t::text, %L order by t::text)), %L) from %s t', E'\n', 'empty', tbl)
    into result;
  return result;
end;
$$;
grant execute on function pg_temp.mbt_id(integer), pg_temp.guarded(), pg_temp.graph_tables(), pg_temp.table_digest(text)
  to anon, authenticated, service_role;

-- Definitions: identical guard text, pinned path, definer, grants unchanged.
-- The shape checks also pin IS NOT DISTINCT FROM: with the NOT EXISTS clause in
-- front, '=' behaves the same for every input, so only the definition shows it.
-- shape:begin
select ok(pg_get_functiondef(sig) ~ 'IF NOT EXISTS \(SELECT 1 FROM public\.workspace_users WHERE id = _target_id AND ws_id = _ws_id\)\s+OR _source_id IS NOT DISTINCT FROM _target_id THEN\s+RAISE EXCEPTION ''Invalid merge target'' USING ERRCODE = ''42501'';',
  fn || ': carries the null-safe target guard') from pg_temp.guarded();
select ok(position('IS NOT DISTINCT FROM _target_id' in prosrc) > 0
  and position('Invalid merge target' in prosrc) < position(early_return in prosrc)
  and position('Invalid merge target' in prosrc) < position(first_write in prosrc)
  and position('Invalid merge target' in prosrc) > position('update_users' in prosrc),
  fn || ': guard sits after the permission checks and before the early return and any write')
  from pg_temp.guarded() g join pg_proc p on p.oid = g.sig;
-- shape:end
select ok(p.prosecdef, fn || ': stays SECURITY DEFINER') from pg_temp.guarded() g join pg_proc p on p.oid = g.sig;
select ok('search_path=pg_catalog, pg_temp' = any(p.proconfig), fn || ': search path is pinned')
  from pg_temp.guarded() g join pg_proc p on p.oid = g.sig;
select ok(not exists (
  select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
  where p.oid = g.sig and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
), fn || ': PUBLIC has no execute') from pg_temp.guarded() g;
select ok(not has_function_privilege('anon', sig, 'EXECUTE'), fn || ': anon has no execute') from pg_temp.guarded();
select ok(has_function_privilege('authenticated', sig, 'EXECUTE') = (fn like 'phase%'),
  fn || ': authenticated execute matches its tier') from pg_temp.guarded();
select ok(has_function_privilege('service_role', sig, 'EXECUTE'), fn || ': service_role keeps execute') from pg_temp.guarded();

-- Fixture: workspace A (merge workspace) and workspace B (another tenant).
insert into auth.users(id) values (pg_temp.mbt_id(1)), (pg_temp.mbt_id(2));
insert into public.users(id) values (pg_temp.mbt_id(1)), (pg_temp.mbt_id(2)) on conflict do nothing;
insert into public.workspaces(id, name, personal, creator_id) values
  (pg_temp.mbt_id(10), 'Merge target guard A', false, pg_temp.mbt_id(1)),
  (pg_temp.mbt_id(20), 'Merge target guard B', false, pg_temp.mbt_id(2));
insert into public.workspace_users(id, ws_id, full_name) values
  (pg_temp.mbt_id(11), pg_temp.mbt_id(10), 'Source'),
  (pg_temp.mbt_id(12), pg_temp.mbt_id(10), 'Target'),
  (pg_temp.mbt_id(21), pg_temp.mbt_id(20), 'Foreign');
-- pg_temp.mbt_id(99) is never inserted: a source that is already deleted.

-- Rows referencing the source in tables of every batched phase.
insert into public.workspace_user_groups(id, ws_id, name) values (pg_temp.mbt_id(30), pg_temp.mbt_id(10), 'Guard group');
insert into public.workspace_user_status_changes(user_id, ws_id, archived, creator_id)
values (pg_temp.mbt_id(11), pg_temp.mbt_id(10), false, pg_temp.mbt_id(11));
insert into public.user_feedbacks(user_id, creator_id, content)
values (pg_temp.mbt_id(11), pg_temp.mbt_id(11), 'Source feedback');
insert into private.external_user_monthly_reports(id, user_id, group_id, title, content, feedback, creator_id, updated_by, updated_at)
values (pg_temp.mbt_id(31), pg_temp.mbt_id(11), pg_temp.mbt_id(30), 'Report', 'Body', 'Note', pg_temp.mbt_id(11), pg_temp.mbt_id(11), now());
insert into private.external_user_monthly_report_logs(report_id, user_id, group_id, creator_id)
values (pg_temp.mbt_id(31), pg_temp.mbt_id(11), pg_temp.mbt_id(30), pg_temp.mbt_id(11));
insert into public.product_categories(id, ws_id, name) values (pg_temp.mbt_id(40), pg_temp.mbt_id(10), 'Guard category');
insert into private.inventory_owners(id, ws_id, name) values (pg_temp.mbt_id(41), pg_temp.mbt_id(10), 'Guard owner');
insert into public.workspace_products(id, ws_id, name, creator_id, category_id, owner_id)
values (pg_temp.mbt_id(42), pg_temp.mbt_id(10), 'Guard product', pg_temp.mbt_id(11), pg_temp.mbt_id(40), pg_temp.mbt_id(41));
insert into private.workspace_promotions(id, ws_id, name, code, value, use_ratio, promo_type, creator_id, owner_id)
values (pg_temp.mbt_id(43), pg_temp.mbt_id(10), 'Guard promo', 'GUARD-PROMO', 1, false, 'REFERRAL', pg_temp.mbt_id(11), pg_temp.mbt_id(11));
insert into private.healthcare_checkups(patient_id, ws_id, creator_id)
values (pg_temp.mbt_id(11), pg_temp.mbt_id(10), pg_temp.mbt_id(1));
insert into public.sent_emails(sender_id, receiver_id, source_name, source_email, email, content, subject, ws_id)
values (pg_temp.mbt_id(1), pg_temp.mbt_id(11), 'Guard', 'guard@example.invalid', 'source@example.invalid', 'Body', 'Subject', pg_temp.mbt_id(10));
insert into private.user_group_posts(id, group_id, creator_id, updated_by)
values (pg_temp.mbt_id(50), pg_temp.mbt_id(30), pg_temp.mbt_id(11), pg_temp.mbt_id(11));
insert into private.user_group_post_logs(post_id, group_id, creator_id)
values (pg_temp.mbt_id(50), pg_temp.mbt_id(30), pg_temp.mbt_id(11));
insert into public.workforce_contracts(ws_id, user_id, start_date)
values (pg_temp.mbt_id(10), pg_temp.mbt_id(11), date '2026-01-01');

create temporary table mbt_baseline as select tbl, pg_temp.table_digest(tbl) as digest from pg_temp.graph_tables() tbl;
create temporary table mbt_seeded as
  select 'public.workspace_user_status_changes' as tbl, 'user_id' as col union all
  select 'public.workspace_user_status_changes', 'creator_id' union all
  select 'public.user_feedbacks', 'user_id' union all
  select 'public.user_feedbacks', 'creator_id' union all
  select 'private.external_user_monthly_reports', 'user_id' union all
  select 'private.external_user_monthly_reports', 'creator_id' union all
  select 'private.external_user_monthly_reports', 'updated_by' union all
  select 'private.external_user_monthly_report_logs', 'user_id' union all
  select 'private.external_user_monthly_report_logs', 'creator_id' union all
  select 'public.workspace_products', 'creator_id' union all
  select 'private.workspace_promotions', 'creator_id' union all
  select 'private.workspace_promotions', 'owner_id' union all
  select 'private.healthcare_checkups', 'patient_id' union all
  select 'public.sent_emails', 'receiver_id' union all
  select 'private.user_group_posts', 'creator_id' union all
  select 'private.user_group_posts', 'updated_by' union all
  select 'private.user_group_post_logs', 'creator_id' union all
  select 'public.workforce_contracts', 'user_id';
create function pg_temp.ref_count(tbl text, col text, id uuid) returns bigint language plpgsql as $$
declare result bigint;
begin
  execute format('select count(*) from %s where %I = $1', tbl, col) into result using id;
  return result;
end;
$$;
select is(pg_temp.ref_count(tbl, col, pg_temp.mbt_id(11)), 1::bigint, tbl || '.' || col || ': seeded on the source')
  from mbt_seeded;

-- Refused calls, as workspace A's creator (has delete_users and update_users).
select set_config('request.jwt.claim.sub', pg_temp.mbt_id(1)::text, true);
select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.mbt_id(1), 'role', 'authenticated')::text, true);
select ok(public.has_workspace_permission(pg_temp.mbt_id(10), pg_temp.mbt_id(1), 'delete_users')
  and public.has_workspace_permission(pg_temp.mbt_id(10), pg_temp.mbt_id(1), 'update_users'),
  'merge actor administers workspace A');

create temporary table mbt_cases(label text, source_id uuid, target_id uuid);
insert into mbt_cases values
  ('foreign target', pg_temp.mbt_id(11), pg_temp.mbt_id(21)),
  ('NULL target', pg_temp.mbt_id(11), null),
  ('target = source', pg_temp.mbt_id(11), pg_temp.mbt_id(11)),
  ('missing target', pg_temp.mbt_id(11), pg_temp.mbt_id(98)),
  ('deleted source, foreign target', pg_temp.mbt_id(99), pg_temp.mbt_id(21)),
  ('deleted source, NULL target', pg_temp.mbt_id(99), null);
grant select on mbt_cases to authenticated, service_role;

set local role authenticated;
select throws_ok(format('select public.merge_workspace_users_%s(%L::uuid, %L::uuid, %L::uuid, 10)',
  phase, c.source_id, c.target_id, pg_temp.mbt_id(10)),
  '42501', 'Invalid merge target', phase || ': ' || c.label || ' is refused')
  from unnest(array['phase1b_batch', 'phase1c_batch', 'phase1d_batch']) phase, mbt_cases c;
reset role;

-- The helpers are service_role-only; the end user's identity still rides in the JWT claims.
set local role service_role;
select throws_ok(format('select public.merge_workspace_users_%s(%L::uuid, %L::uuid, %L::uuid, %L, %L, 10)',
  helper, c.source_id, c.target_id, pg_temp.mbt_id(10), r.tbl, r.col),
  '42501', 'Invalid merge target', helper || ' ' || r.tbl || '.' || r.col || ': ' || c.label || ' is refused')
  from unnest(array['batch_update', 'table_batch']) helper, mbt_cases c,
    (values ('user_feedbacks', 'user_id'), ('workspace_promotions', 'owner_id'), ('workforce_contracts', 'user_id')) r(tbl, col);
reset role;

-- Nothing moved: every table phases 1b-1d write is byte-identical, and no row points at the foreign user.
select is(pg_temp.table_digest(b.tbl), b.digest, b.tbl || ': unchanged after refused calls') from mbt_baseline b;
select is(pg_temp.ref_count(tbl, col, pg_temp.mbt_id(21)), 0::bigint, tbl || '.' || col || ': no row points at the foreign user')
  from mbt_seeded;
select is((select ws_id || ':' || full_name from public.workspace_users where id = pg_temp.mbt_id(21)),
  pg_temp.mbt_id(20) || ':Foreign', 'foreign workspace user is untouched');

-- A same-workspace merge still runs end to end: 1a -> 1d batches, then phases 2 and 3.
set local role authenticated;
select is((public.merge_workspace_users_phase1a_batch(pg_temp.mbt_id(11), pg_temp.mbt_id(12), pg_temp.mbt_id(10), 1000)->>'success')::boolean,
  true, 'same-workspace phase1a_batch succeeds');
select is((public.merge_workspace_users_phase1b_batch(pg_temp.mbt_id(11), pg_temp.mbt_id(12), pg_temp.mbt_id(10), 1000)->>'success')::boolean,
  true, 'same-workspace phase1b_batch succeeds');
select is((public.merge_workspace_users_phase1c_batch(pg_temp.mbt_id(11), pg_temp.mbt_id(12), pg_temp.mbt_id(10), 1000)->>'success')::boolean,
  true, 'same-workspace phase1c_batch succeeds');
select is((public.merge_workspace_users_phase1d_batch(pg_temp.mbt_id(11), pg_temp.mbt_id(12), pg_temp.mbt_id(10), 1000)->>'success')::boolean,
  true, 'same-workspace phase1d_batch succeeds');
select is((public.merge_workspace_users_phase2(pg_temp.mbt_id(11), pg_temp.mbt_id(12), pg_temp.mbt_id(10))->>'success')::boolean,
  true, 'same-workspace phase2 succeeds');
select is((public.merge_workspace_users_phase3(pg_temp.mbt_id(11), pg_temp.mbt_id(12), pg_temp.mbt_id(10))->>'success')::boolean,
  true, 'same-workspace phase3 succeeds');
reset role;
-- private.external_user_monthly_reports has an AFTER UPDATE audit trigger that appends
-- rows to external_user_monthly_report_logs with the updated user_id, so target count >= 1 there.
select ok(
  case
    when tbl = 'private.external_user_monthly_report_logs' and col = 'user_id'
      then pg_temp.ref_count(tbl, col, pg_temp.mbt_id(12)) >= 1
    else pg_temp.ref_count(tbl, col, pg_temp.mbt_id(12)) = 1
  end,
  tbl || '.' || col || ': moved to the target')
  from mbt_seeded;
select is(pg_temp.ref_count(tbl, col, pg_temp.mbt_id(11)), 0::bigint, tbl || '.' || col || ': nothing left on the source')
  from mbt_seeded;

-- A resumed batch after the source is gone still passes the guard with a valid target.
set local role service_role;
select is((public.merge_workspace_users_table_batch(pg_temp.mbt_id(99), pg_temp.mbt_id(12), pg_temp.mbt_id(10), 'user_feedbacks', 'user_id', 10)->>'message'),
  'Source user already deleted', 'table_batch: valid target with a deleted source returns the early result');
select is((public.merge_workspace_users_batch_update(pg_temp.mbt_id(99), pg_temp.mbt_id(12), pg_temp.mbt_id(10), 'user_feedbacks', 'user_id', 10)->>'message'),
  'Source user already deleted', 'batch_update: valid target with a deleted source returns the early result');
reset role;
set local role authenticated;
select is((public.merge_workspace_users_phase1b_batch(pg_temp.mbt_id(99), pg_temp.mbt_id(12), pg_temp.mbt_id(10), 10)->>'message'),
  'Source user already deleted', 'phase1b_batch: valid target with a deleted source returns the early result');
reset role;

select * from finish();
rollback;
