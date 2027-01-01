begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

insert into auth.users (id, aud, role, email, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-4000-8000-00000005a101', 'authenticated', 'authenticated', 'notes-host@example.com', now(), now(), now()),
  ('00000000-0000-4000-8000-00000005a102', 'authenticated', 'authenticated', 'notes-writer@example.com', now(), now(), now()),
  ('00000000-0000-4000-8000-00000005a103', 'authenticated', 'authenticated', 'notes-member@example.com', now(), now(), now()),
  ('00000000-0000-4000-8000-00000005a104', 'authenticated', 'authenticated', 'notes-outsider@example.com', now(), now(), now())
on conflict (id) do nothing;

insert into public.users (id, display_name)
values
  ('00000000-0000-4000-8000-00000005a101', 'Notes Host'),
  ('00000000-0000-4000-8000-00000005a102', 'Notes Writer'),
  ('00000000-0000-4000-8000-00000005a103', 'Notes Member'),
  ('00000000-0000-4000-8000-00000005a104', 'Notes Outsider')
on conflict (id) do nothing;

insert into public.workspaces (id, name, creator_id, personal)
values ('00000000-0000-4000-8000-00000005a201', 'Notes Workspace', '00000000-0000-4000-8000-00000005a101', false)
on conflict (id) do nothing;

insert into public.workspace_members (ws_id, user_id, type)
values
  ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a101', 'MEMBER'),
  ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a102', 'MEMBER'),
  ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a103', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

set local role service_role;
select set_config('request.jwt.claims', '', true);

insert into public.notes (id, ws_id, creator_id, title, content)
values
  ('00000000-0000-4000-8000-00000005a301', '00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a102', 'Plain', '{"type":"doc","content":[]}'),
  ('00000000-0000-4000-8000-00000005a302', '00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a102', 'Locked', '{"type":"doc","attrs":{"tuturuuuLock":{"version":1,"mode":"device"}},"content":[]}'),
  ('00000000-0000-4000-8000-00000005a303', '00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a103', 'Member', '{"type":"doc","content":[]}');

reset role;

-- The writer
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000005a102","email":"notes-writer@example.com","role":"authenticated"}', true);

select results_eq(
  $$select title from public.notes order by title$$,
  $$values ('Locked'::text), ('Plain'::text)$$,
  'the writer reads their own notes'
);
select results_eq(
  $$insert into public.notes (id, ws_id, creator_id, title, content) values ('00000000-0000-4000-8000-00000005a304', '00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a102', 'New', '{"type":"doc","content":[]}') returning title$$,
  $$values ('New'::text)$$,
  'the writer creates a note and gets it back'
);
select results_eq(
  $$update public.notes set title = 'Edited' where id = '00000000-0000-4000-8000-00000005a301' returning title$$,
  $$values ('Edited'::text)$$,
  'the writer updates a note and gets it back'
);
select results_eq(
  $$update public.notes set archived = true, deleted = true where id = '00000000-0000-4000-8000-00000005a304' returning title$$,
  $$values ('New'::text)$$,
  'the writer archives and hides a note'
);
select results_eq(
  $$delete from public.notes where id = '00000000-0000-4000-8000-00000005a304' returning title$$,
  $$values ('New'::text)$$,
  'the writer deletes a note'
);
select throws_ok(
  $$insert into public.notes (ws_id, creator_id, title, content) values ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a103', 'Other name', '{"type":"doc","content":[]}')$$,
  '42501', null,
  'a new note carries the ID of the person who creates it'
);
select throws_ok(
  $$update public.notes set creator_id = '00000000-0000-4000-8000-00000005a103' where id = '00000000-0000-4000-8000-00000005a301'$$,
  '42501', null,
  'a note keeps its writer'
);

-- Another member of the workspace
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000005a103","email":"notes-member@example.com","role":"authenticated"}', true);

select results_eq(
  $$select title from public.notes order by title$$,
  $$values ('Member'::text)$$,
  'a member reads their own notes'
);
select is_empty(
  $$update public.notes set title = 'Changed' where creator_id <> '00000000-0000-4000-8000-00000005a103' returning id$$,
  'a member updates their own notes'
);
select is_empty(
  $$delete from public.notes where creator_id <> '00000000-0000-4000-8000-00000005a103' returning id$$,
  'a member deletes their own notes'
);
select throws_ok(
  $$insert into public.notes (ws_id, creator_id, title, content) values ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a102', 'Other name', '{"type":"doc","content":[]}')$$,
  '42501', null,
  'a member creates notes with their own ID'
);

-- The person who created the workspace
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000005a101","email":"notes-host@example.com","role":"authenticated"}', true);

select is_empty($$select id from public.notes$$, 'the workspace creator reads their own notes');

-- Not a member
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000005a104","email":"notes-outsider@example.com","role":"authenticated"}', true);

select is_empty($$select id from public.notes$$, 'a person outside the workspace reads no notes');
select is_empty(
  $$update public.notes set title = 'Changed' where ws_id = '00000000-0000-4000-8000-00000005a201' returning id$$,
  'a person outside the workspace updates no notes'
);
select is_empty(
  $$delete from public.notes where ws_id = '00000000-0000-4000-8000-00000005a201' returning id$$,
  'a person outside the workspace deletes no notes'
);
select throws_ok(
  $$insert into public.notes (ws_id, creator_id, title, content) values ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a104', 'Outside', '{"type":"doc","content":[]}')$$,
  '42501', null,
  'a person outside the workspace creates no notes'
);

-- Signed out. The role either has no right to the table or gets no rows.
reset role;
create function pg_temp.rows_touched(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then
  return 0;
end $$;
grant execute on function pg_temp.rows_touched(text) to anon;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select is(pg_temp.rows_touched($$select id from public.notes$$), 0::bigint, 'signed out: no notes to read');
select is(pg_temp.rows_touched($$update public.notes set title = 'Changed' where ws_id = '00000000-0000-4000-8000-00000005a201'$$), 0::bigint, 'signed out: no notes to update');
select is(pg_temp.rows_touched($$delete from public.notes where ws_id = '00000000-0000-4000-8000-00000005a201'$$), 0::bigint, 'signed out: no notes to delete');
select throws_ok(
  $$insert into public.notes (ws_id, creator_id, title, content) values ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a102', 'Signed out', '{"type":"doc","content":[]}')$$,
  '42501', null,
  'signed out: no note is created'
);

-- The writer after leaving the workspace
reset role;
select set_config('request.jwt.claims', '', true);
delete from public.workspace_members
where ws_id = '00000000-0000-4000-8000-00000005a201'
  and user_id = '00000000-0000-4000-8000-00000005a102';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000005a102","email":"notes-writer@example.com","role":"authenticated"}', true);

select is_empty($$select id from public.notes$$, 'a former member reads no notes there');
select throws_ok(
  $$insert into public.notes (ws_id, creator_id, title, content) values ('00000000-0000-4000-8000-00000005a201', '00000000-0000-4000-8000-00000005a102', 'Later', '{"type":"doc","content":[]}')$$,
  '42501', null,
  'a former member creates no notes there'
);

-- What is stored in the end
reset role;
select results_eq(
  $$select title from public.notes where ws_id = '00000000-0000-4000-8000-00000005a201' order by title$$,
  $$values ('Edited'::text), ('Locked'::text), ('Member'::text)$$,
  'only the allowed changes are stored'
);
select is(
  (select count(*)::integer from pg_policy where polrelid = 'public.notes'::regclass and polpermissive),
  4,
  'four permissive rules: read, create, update and delete'
);

select * from finish();
rollback;
