begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(42);

insert into auth.users (id, aud, role, email, email_confirmed_at)
values
  ('a3d70000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'artifact-owner@example.invalid', now()),
  ('a3d70000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'artifact-guest@example.invalid', now()),
  ('a3d70000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'artifact-other@example.invalid', now());

select id as ws_id from public.workspaces
where personal and creator_id = 'a3d70000-0000-4000-8000-000000000001'
\gset

insert into public.workspace_meetings (id, ws_id, creator_id, name, time)
values ('a3d70000-0000-4000-8000-000000000010', :'ws_id', 'a3d70000-0000-4000-8000-000000000001', 'Artifact test', now());

select private.read_meeting_document('a3d70000-0000-4000-8000-000000000010')->>'documentId' as doc_id
\gset

select ok(
  not has_table_privilege('authenticated', 'private.document_access_grants', 'select')
  and not has_function_privilege('authenticated', 'private.record_meeting_document_interaction(uuid,uuid,uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.authorize_meeting_document_join(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'private.manage_document_artifact_access(uuid,uuid,text,text,text,uuid,boolean)', 'execute'),
  'client roles cannot read, forge or manage grants directly'
);

set local role service_role;
select is(private.read_document_artifact_role(:'doc_id', 'a3d70000-0000-4000-8000-000000000001')->>'role',
  'owner', 'meeting creator owns its document');
select is(private.read_document_artifact_role(:'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'role',
  null, 'guest has no persistent access before a qualifying interaction');

select throws_ok(
  format('select private.record_meeting_document_interaction(%L, %L, %L, %L)',
    'a3d70000-0000-4000-8000-000000000020', :'doc_id', 'a3d70000-0000-4000-8000-000000000002', 'editor'),
  'P0002', 'Meeting document not found', 'guest interaction cannot grant access across meetings');

select is(private.authorize_meeting_document_join(
  'a3d70000-0000-4000-8000-000000000010', :'doc_id', 'a3d70000-0000-4000-8000-000000000002'),
  '{"state":"authorized","role":"viewer"}'::jsonb, 'an admitted participant without a grant joins as viewer');
select is(private.read_document_artifact_role(:'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'role',
  'viewer', 'the admitted viewer keeps view access');
select ok((select meeting_id = 'a3d70000-0000-4000-8000-000000000010' and granted_at is not null
  from private.document_access_grants where document_id = :'doc_id'), 'the grant records meeting and time');

-- A grant without an interaction timestamp exercises the conflict update.
update private.document_access_grants set interacted_at = null
where document_id = :'doc_id' and account_id = 'a3d70000-0000-4000-8000-000000000002';
select is(private.authorize_meeting_document_join(
  'a3d70000-0000-4000-8000-000000000010', :'doc_id', 'a3d70000-0000-4000-8000-000000000002'),
  '{"state":"authorized","role":"viewer"}'::jsonb, 'a viewer rejoining still receives a viewer ticket');
select is(private.read_document_artifact_role(:'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'role',
  'viewer', 'recording a viewer interaction never raises the persisted role');
select ok((select interacted_at is not null from private.document_access_grants
  where document_id = :'doc_id' and account_id = 'a3d70000-0000-4000-8000-000000000002'),
  'the rejoin exercises the interaction upsert');

select throws_ok(
  format('select private.manage_document_artifact_access(%L, %L, %L)',
    :'doc_id', 'a3d70000-0000-4000-8000-000000000002', 'list'),
  '42501', 'Only the document owner can manage access', 'viewers cannot manage access');

select throws_ok(
  format('select private.write_shared_document_content(%L, %L, %L, now())',
    :'doc_id', 'a3d70000-0000-4000-8000-000000000002', '{"type":"doc","content":[]}'),
  '42501', 'Editor access required', 'viewers cannot save changes');

select ok(private.record_meeting_document_interaction(
  'a3d70000-0000-4000-8000-000000000010', :'doc_id', 'a3d70000-0000-4000-8000-000000000002', 'editor'),
  'the admitted editor keeps edit access');
select is(private.read_document_artifact_role(:'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'role',
  'editor', 'the persisted tier follows the authoritative interaction role');

select is(private.read_shared_meeting_document_channel(:'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'role',
  'editor', 'the post-call editor can join the same document channel');
select throws_ok(
  format('select private.write_shared_document_content(%L, %L, %L, now())',
    :'doc_id', 'a3d70000-0000-4000-8000-000000000002', '{"type":"doc","content":[]}'),
  '40001', 'The meeting channel owns document content',
  'an editor cannot collide with the authoritative meeting checkpoint');

select private.manage_document_artifact_access(:'doc_id', 'a3d70000-0000-4000-8000-000000000001',
  'revoke', p_account_id => 'a3d70000-0000-4000-8000-000000000002')->>'ownerId' as owner_id
\gset
select is(private.record_meeting_document_interaction(
  'a3d70000-0000-4000-8000-000000000010', :'doc_id', 'a3d70000-0000-4000-8000-000000000002', 'editor'),
  false, 'a repeated interaction cannot restore revoked access');

select is(private.read_shared_meeting_document_channel(:'doc_id', 'a3d70000-0000-4000-8000-000000000002'),
  null::jsonb, 'a revoked editor cannot mint another document-channel ticket');
select is(private.read_document_artifact_role(:'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'revoked',
  'true', 'Meet distinguishes a revoked grant from an absent grant');
select is(private.authorize_meeting_document_join(
  'a3d70000-0000-4000-8000-000000000010', :'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'state',
  'revoked', 'a revoked admitted participant cannot obtain a Meet viewer ticket');

select is(private.read_shared_document(:'doc_id', 'a3d70000-0000-4000-8000-000000000002'),
  null::jsonb, 'a revoked editor cannot fetch stored content');

select private.manage_document_artifact_access(:'doc_id', 'a3d70000-0000-4000-8000-000000000001',
  'link', p_link_enabled => true)->>'linkToken' as token
\gset
select is(private.read_document_artifact_role(:'doc_id', 'a3d70000-0000-4000-8000-000000000003', :'token')->>'role',
  'viewer', 'a signed-in bearer of a link receives view access only');
select is(private.read_document_artifact_role(:'doc_id', null, :'token')->>'role',
  null, 'the link grants no access to an anonymous actor');
select matches(:'token'::text, '^[A-Za-z0-9_-]{43}$', 'link token encodes 256 random bits');
select is((select link_hash from private.document_access_settings where document_id = :'doc_id'),
  extensions.digest(:'token'::text, 'sha256'), 'only the SHA-256 link digest is stored');
select is(private.manage_document_artifact_access(:'doc_id', 'a3d70000-0000-4000-8000-000000000001',
  'list')->>'linkToken', null, 'list never returns bearer token material');
select private.manage_document_artifact_access(:'doc_id', 'a3d70000-0000-4000-8000-000000000001',
  'link', p_link_enabled => true)->>'linkToken' as rotated_token
\gset
select isnt(:'rotated_token'::text, :'token'::text, 'reissuing creates a new bearer token');
select is(private.read_shared_document(:'doc_id', 'a3d70000-0000-4000-8000-000000000003', :'token'),
  null::jsonb, 'rotation revokes the old token');


select private.manage_document_artifact_access(:'doc_id', 'a3d70000-0000-4000-8000-000000000001',
  'grant', p_email => ' ARTIFACT-GUEST@example.invalid ', p_role => 'viewer')->>'ownerId' as owner_id
\gset
select is(private.read_shared_meeting_document_channel(:'doc_id', 'a3d70000-0000-4000-8000-000000000002')->>'role',
  'viewer', 'the owner can restore access to a confirmed external account by email');

select private.manage_document_artifact_access(:'doc_id', 'a3d70000-0000-4000-8000-000000000001',
  'link', p_link_enabled => false)->>'ownerId' as owner_id
\gset
select is(private.read_shared_document(:'doc_id', 'a3d70000-0000-4000-8000-000000000003', :'rotated_token'),
  null::jsonb, 'a disabled link cannot read the artifact');

select is(private.read_shared_document(:'doc_id', 'a3d70000-0000-4000-8000-000000000002',
  p_workspace_id => 'a3d70000-0000-4000-8000-000000000099'),
  null::jsonb, 'a document grant cannot be used through the wrong workspace path');

select private.manage_document_artifact_access(:'doc_id', 'a3d70000-0000-4000-8000-000000000001',
  'grant', p_email => 'artifact-other@example.invalid', p_role => 'editor')->>'ownerId' as owner_id
\gset
select ok(private.record_meeting_document_interaction(
  'a3d70000-0000-4000-8000-000000000010', :'doc_id', 'a3d70000-0000-4000-8000-000000000003', 'editor'),
  'an explicitly invited editor still records a qualifying interaction');
select ok((select is_direct and role = 'editor' and interacted_at is not null
  and meeting_id = 'a3d70000-0000-4000-8000-000000000010'
  from private.document_access_grants where document_id = :'doc_id'
    and account_id = 'a3d70000-0000-4000-8000-000000000003'),
  'meeting provenance coexists with the owner-granted editor role');

select is((select count(*) from public.workspace_members
  where ws_id = :'ws_id' and user_id in ('a3d70000-0000-4000-8000-000000000002', 'a3d70000-0000-4000-8000-000000000003')),
  0::bigint, 'document grants never enroll guests in the Personal workspace');

reset role;
-- These legacy account FKs do not cascade account rekeys.
delete from public.workspace_members where user_id = 'a3d70000-0000-4000-8000-000000000003';
delete from public.user_private_details where user_id = 'a3d70000-0000-4000-8000-000000000003';
update private.document_access_settings
set owner_id = 'a3d70000-0000-4000-8000-000000000003'
where document_id = :'doc_id';
select lives_ok($$
  update public.users set id = 'a3d70000-0000-4000-8000-000000000005'
  where id = 'a3d70000-0000-4000-8000-000000000003'
$$, 'an artifact grant follows a real account rekey');
select ok(exists(select 1 from private.document_access_grants where
  document_id = :'doc_id' and account_id = 'a3d70000-0000-4000-8000-000000000005'),
  'the rekeyed account retains its artifact grant');
select is((select owner_id from private.document_access_settings where document_id = :'doc_id'),
  'a3d70000-0000-4000-8000-000000000005'::uuid, 'account rekey also cascades into artifact settings');
insert into public.workspaces (id, name, personal, creator_id)
values ('a3d70000-0000-4000-8000-000000000020', 'Team', false, 'a3d70000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id)
values ('a3d70000-0000-4000-8000-000000000020', 'a3d70000-0000-4000-8000-000000000002');
insert into public.workspace_documents (id, ws_id, name, owner_id)
values
  ('a3d70000-0000-4000-8000-000000000021', 'a3d70000-0000-4000-8000-000000000020', 'Team document', 'a3d70000-0000-4000-8000-000000000002'),
  ('a3d70000-0000-4000-8000-000000000022', :'ws_id', 'Historical Personal document', 'a3d70000-0000-4000-8000-000000000002');
select is(private.document_access_owner('a3d70000-0000-4000-8000-000000000021'),
  'a3d70000-0000-4000-8000-000000000002'::uuid, 'current team author owns the artifact');
delete from public.workspace_members where ws_id = 'a3d70000-0000-4000-8000-000000000020'
  and user_id = 'a3d70000-0000-4000-8000-000000000002';
select is(private.read_shared_document('a3d70000-0000-4000-8000-000000000021',
  'a3d70000-0000-4000-8000-000000000002'), null::jsonb, 'removed team author has no implicit artifact access');
insert into private.document_access_grants (document_id, account_id, role, is_direct)
values ('a3d70000-0000-4000-8000-000000000021', 'a3d70000-0000-4000-8000-000000000002', 'viewer', true);
select is(private.read_shared_document('a3d70000-0000-4000-8000-000000000021',
  'a3d70000-0000-4000-8000-000000000002')->>'role', 'viewer', 'a removed author retains only explicitly granted access');

alter table public.workspace_members disable trigger trg_enforce_personal_workspace_single_member;
alter table public.workspace_members disable trigger trg_enforce_personal_ws_member_limit;
insert into public.workspace_members (ws_id, user_id)
values (:'ws_id', 'a3d70000-0000-4000-8000-000000000002');
alter table public.workspace_members enable trigger trg_enforce_personal_ws_member_limit;
alter table public.workspace_members enable trigger trg_enforce_personal_workspace_single_member;
select is(private.read_shared_document('a3d70000-0000-4000-8000-000000000022',
  'a3d70000-0000-4000-8000-000000000002'), null::jsonb, 'legacy Personal membership and authorship confer no implicit access');
select is(private.read_shared_document('a3d70000-0000-4000-8000-000000000022',
  'a3d70000-0000-4000-8000-000000000001')->>'role', 'owner', 'Personal creator owns the historical artifact');

select * from finish();
rollback;
