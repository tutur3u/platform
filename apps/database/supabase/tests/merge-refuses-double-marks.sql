-- A merge is refused, and changes nothing, while both contacts have a mark in
-- the same gradebook column or belong to different accounts, and the accounts are
-- named first (20261229100002). Every way to merge is tried: the
-- first step of a merge in steps, the step that moves marks, and a whole merge.
-- Synthetic fixtures only; ids are 00000000-0000-4000-8000-0000000be<n>.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(26);

create function pg_temp.id(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000be' || lpad(n::text, 3, '0'))::uuid
$$;
-- 'merged', the kinds of data that refused the merge, or another error code.
create function pg_temp.try_merge(p_way text, p_source int, p_target int default 100) returns text language plpgsql as $$
declare
  v_detail text;
  v_answer jsonb := '{"success": true}';
begin
  if p_way = 'first step' then
    perform private.clear_phased_contact_merge_provenance(pg_temp.id(10), pg_temp.id(p_source), pg_temp.id(p_target), pg_temp.id(1));
  elsif p_way = 'marks step' then
    v_answer := public.merge_workspace_users_phase2(pg_temp.id(p_source), pg_temp.id(p_target), pg_temp.id(10));
  else
    v_answer := public.merge_workspace_users(pg_temp.id(p_source), pg_temp.id(p_target), pg_temp.id(10));
  end if;
  return case when (v_answer->>'success')::boolean then 'merged' else v_answer->>'error' end;
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return case when sqlerrm = 'CONTACT_MERGE_BLOCKED' then v_detail else sqlstate end;
end;
$$;
-- Every mark and feedback of one contact, by column.
create function pg_temp.marks(p_contact int) returns text language sql as $$
  select string_agg(format('%s=%s/%s', right(m.indicator_id::text, 2), coalesce(trim_scale(m.value)::text, '-'),
    coalesce(f.feedback, '-')), ' ' order by m.indicator_id)
  from public.user_indicators m left join private.teach_mark_feedback f using (user_id, indicator_id)
  where m.user_id = pg_temp.id(p_contact)
$$;
grant execute on function pg_temp.id(int), pg_temp.try_merge(text, int, int) to authenticated, service_role;

insert into auth.users(id) select pg_temp.id(n) from generate_series(1, 4) n on conflict (id) do nothing;
insert into public.workspaces(id, name, creator_id) values (pg_temp.id(10), 'Double mark fixture', pg_temp.id(1));
insert into public.workspace_user_groups(id, ws_id, name) values (pg_temp.id(20), pg_temp.id(10), 'Synthetic group');
insert into public.user_group_metrics(id, ws_id, group_id, name, unit, factor)
select pg_temp.id(n), pg_temp.id(10), pg_temp.id(20), 'Column ' || n, 'points', 1 from generate_series(40, 45) n;
insert into public.workspace_users(id, ws_id, full_name)
select pg_temp.id(n), pg_temp.id(10), 'Synthetic contact' from unnest(array[100, 110, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212]) n;

-- Contact 100 is kept: a mark in column 40, an empty cell in 41 and 45, nothing in
-- 42 and 43, and feedback without a mark in 44.
insert into public.user_indicators(user_id, indicator_id, value) values
  (pg_temp.id(100), pg_temp.id(40), 7), (pg_temp.id(100), pg_temp.id(41), null),
  (pg_temp.id(100), pg_temp.id(44), null), (pg_temp.id(100), pg_temp.id(45), null),
  (pg_temp.id(201), pg_temp.id(40), 5),    -- another mark
  (pg_temp.id(202), pg_temp.id(40), null), -- feedback without a mark
  (pg_temp.id(203), pg_temp.id(44), 6),    -- a mark where the kept contact has only feedback
  (pg_temp.id(204), pg_temp.id(40), 7),    -- the same mark
  (pg_temp.id(205), pg_temp.id(40), null), -- an empty cell
  (pg_temp.id(206), pg_temp.id(40), null), -- an empty cell
  (pg_temp.id(207), pg_temp.id(42), 8),    -- a mark that only this contact has
  (pg_temp.id(208), pg_temp.id(43), 9),    -- a mark that only this contact has
  (pg_temp.id(209), pg_temp.id(41), 6),    -- a mark where the kept contact has an empty cell
  (pg_temp.id(210), pg_temp.id(45), null); -- feedback where the kept contact has an empty cell
insert into private.teach_mark_feedback(user_id, indicator_id, feedback) values
  (pg_temp.id(100), pg_temp.id(44), 'Late'),
  (pg_temp.id(201), pg_temp.id(40), 'Kept'), (pg_temp.id(202), pg_temp.id(40), 'Was away'),
  (pg_temp.id(207), pg_temp.id(42), 'Moves in steps'), (pg_temp.id(208), pg_temp.id(43), 'Moves at once'),
  (pg_temp.id(209), pg_temp.id(41), 'Fills in steps'), (pg_temp.id(210), pg_temp.id(45), 'Fills at once');

create temporary table cases(source int primary key, before text, about text) on commit drop;
insert into cases select n, pg_temp.marks(n), about from (values
  (201, 'another mark with feedback'), (202, 'feedback without a mark'),
  (203, 'a mark beside feedback without a mark'), (204, 'the same mark')) c(n, about);
create temporary table answers(way text, source int, answer text) on commit drop;
grant insert, select on answers, cases to authenticated, service_role;

select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
insert into answers select 'first step', source, pg_temp.try_merge('first step', source) from cases;
insert into answers select 'first step', n, pg_temp.try_merge('first step', n) from unnest(array[205, 207, 209]) n;
reset role;
-- Someone who may not merge learns nothing about the marks.
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', pg_temp.id(2))::text, true);
set local role authenticated;
insert into answers values ('no rights', 201, pg_temp.try_merge('marks step', 201));
reset role;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', pg_temp.id(1))::text, true);
set local role authenticated;
insert into answers select way, source, pg_temp.try_merge(way, source) from cases, unnest(array['marks step', 'whole merge']) way;
reset role;

select is((select string_agg(way || ': ' || answer, '; ' order by way) from answers
    where answers.source = cases.source and way <> 'no rights'),
  'first step: double_marks; marks step: double_marks; whole merge: double_marks', 'refused every way: ' || about)
from cases order by source;
select is(pg_temp.marks(source), before, 'refused: marks and feedback are unchanged: ' || about) from cases order by source;
select is(pg_temp.marks(100), '40=7/- 41=-/- 44=-/Late 45=-/-', 'refused: the kept contact is unchanged');
select is((select count(*)::int from public.workspace_users join cases on id = pg_temp.id(source)), 4, 'refused: every contact is still there');
select is((select answer from answers where way = 'no rights'), '42501', 'without the rights the marks are not mentioned');

-- An empty cell on either side does not stop a merge, and every mark without a
-- double moves with its feedback, also into an empty cell.
select is((select string_agg(answer, ' ') from answers where way = 'first step' and source in (205, 207, 209)), 'merged merged merged', 'a merge in steps may start');
set local role authenticated;
insert into answers select 'marks step', n, pg_temp.try_merge('marks step', n) from unnest(array[205, 207, 209]) n;
insert into answers select 'whole merge', n, pg_temp.try_merge('whole merge', n) from unnest(array[206, 208, 210]) n;
reset role;
select is((select string_agg(answer, ' ') from answers where source in (205, 207, 209) and way = 'marks step'), 'merged merged merged', 'the marks step runs');
select is((select string_agg(answer, ' ') from answers where source in (206, 208, 210) and way = 'whole merge'), 'merged merged merged', 'a whole merge runs');
select is(pg_temp.marks(100), '40=7/- 41=6/Fills in steps 42=8/Moves in steps 43=9/Moves at once 44=-/Late 45=-/Fills at once',
  'the kept contact has every mark and its feedback');

-- A mark added after the first step is found by the step that moves marks.
insert into public.user_indicators(user_id, indicator_id, value) values (pg_temp.id(205), pg_temp.id(42), 3);
set local role authenticated;
insert into answers values ('added later', 205, pg_temp.try_merge('marks step', 205));
reset role;
select is((select answer from answers where way = 'added later'), 'double_marks', 'a mark added during a merge in steps stops it');
select is(pg_temp.marks(205), '42=3/-', 'and that mark is still there');

-- Contacts 110, 211 and 212 belong to different accounts. 110 and 211 also have a
-- mark in the same column: the accounts are named, because clearing a mark would
-- not help. 212 has no mark at all.
insert into public.workspace_user_linked_users(ws_id, platform_user_id, virtual_user_id)
values (pg_temp.id(10), pg_temp.id(3), pg_temp.id(110)), (pg_temp.id(10), pg_temp.id(4), pg_temp.id(211)),
  (pg_temp.id(10), pg_temp.id(2), pg_temp.id(212))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.user_indicators(user_id, indicator_id, value) values
  (pg_temp.id(110), pg_temp.id(40), 4), (pg_temp.id(110), pg_temp.id(41), null),
  (pg_temp.id(211), pg_temp.id(40), 9), (pg_temp.id(211), pg_temp.id(41), 6);
insert into private.teach_mark_feedback(user_id, indicator_id, feedback) values (pg_temp.id(211), pg_temp.id(41), 'Stays');
create temporary table two_accounts(way text, source int, answer text) on commit drop;
grant insert on two_accounts to authenticated, service_role;
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
insert into two_accounts select 'first step', n, pg_temp.try_merge('first step', n, 110) from unnest(array[211, 212]) n;
-- Only 110 has an account here, so the marks are what stops this one.
insert into two_accounts values ('one account', 204, pg_temp.try_merge('first step', 204, 110));
reset role;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', pg_temp.id(2))::text, true);
set local role authenticated;
insert into two_accounts values ('no rights', 211, pg_temp.try_merge('marks step', 211, 110));
reset role;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', pg_temp.id(1))::text, true);
set local role authenticated;
insert into two_accounts select way, n, pg_temp.try_merge(way, n, 110)
from unnest(array[211, 212]) n, unnest(array['marks step', 'whole merge']) way;
reset role;
select is((select string_agg(way || ': ' || answer, '; ' order by way) from two_accounts where source = n and way <> 'no rights'),
  'first step: different_accounts; marks step: different_accounts; whole merge: different_accounts', 'two accounts, refused every way: ' || about)
from (values (211, 'with a mark in the same column'), (212, 'without a mark')) c(n, about) order by n;
select is(pg_temp.marks(110) || ' | ' || pg_temp.marks(211), '40=4/- 41=-/- | 40=9/- 41=6/Stays', 'two accounts: every cell is as before');
select is((select count(*)::int from public.workspace_user_linked_users
  where (virtual_user_id, platform_user_id) in ((pg_temp.id(110), pg_temp.id(3)), (pg_temp.id(211), pg_temp.id(4)), (pg_temp.id(212), pg_temp.id(2)))),
  3, 'two accounts: every link is as before');
select is((select answer from two_accounts where way = 'no rights'), '42501', 'without the rights the accounts are not mentioned');
select is((select answer from two_accounts where way = 'one account'), 'double_marks', 'one account does not count as two');

select ok(not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) role_name, unnest(array[
    'private.clear_empty_cells_for_contact_merge(uuid,uuid)',
    'private.refuse_contact_merge_with_double_marks(uuid,uuid)', 'private.refuse_contact_merge_with_different_accounts(uuid,uuid,uuid)',
    'private.can_merge_teacher_contact(uuid,uuid,uuid,uuid)'
  ]) fn where has_function_privilege(role_name, fn, 'execute')
), 'nobody can call the checks directly');
select ok(has_function_privilege('service_role', 'private.clear_phased_contact_merge_provenance(uuid,uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.clear_phased_contact_merge_provenance(uuid,uuid,uuid,uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.merge_workspace_users_phase2(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.merge_workspace_users_phase2(uuid,uuid,uuid)', 'execute'), 'the changed functions keep their grants');
select ok(pg_get_functiondef('private.can_merge_teacher_contact(uuid,uuid,uuid,uuid)'::regprocedure)
  ~ 'user_indicators[^;]*for update;\s+perform private\.refuse_contact_merge_with_double_marks', 'marks are held before they are checked');

select * from finish();
rollback;
