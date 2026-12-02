begin;
set local search_path = public, extensions;
select plan(16);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
  ('76270000-0000-4000-8000-000000000001', 'meet-mint-owner@example.com', now(), '{}', '{}'),
  ('76270000-0000-4000-8000-000000000002', 'meet-mint-host@example.com', now(), '{}', '{}'),
  ('76270000-0000-4000-8000-000000000003', 'meet-mint-member@example.com', now(), '{}', '{}');

insert into public.workspaces (id, name, personal, creator_id) values
  ('76270000-0000-4000-8000-000000000004','Meet mint fixture',false,'76270000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type) values
  ('76270000-0000-4000-8000-000000000004','76270000-0000-4000-8000-000000000002','MEMBER'),
  ('76270000-0000-4000-8000-000000000004','76270000-0000-4000-8000-000000000003','MEMBER');

insert into public.workspace_meetings (id, ws_id, name, creator_id) values
  ('76270000-0000-4000-8000-000000000005','76270000-0000-4000-8000-000000000004',
   'Meet mint fixture','76270000-0000-4000-8000-000000000002');

insert into private.meet_ai_room_settings (meeting_id, credit_source, payer_ws_id, authorized_by) values
  ('76270000-0000-4000-8000-000000000005','workspace_key',
   '76270000-0000-4000-8000-000000000004','76270000-0000-4000-8000-000000000002');

select is((select status from public.put_workspace_ai_provider_key(
  '76270000-0000-4000-8000-000000000004', 'google',
  '76270000-0000-4000-8000-000000000006', null,
  '76270000-0000-4000-8000-000000000007', 1::smallint, '\x01', '\x02',
  '1234', '76270000-0000-4000-8000-000000000001'
)), 'ok', 'fixture stores a Meet workspace credential');

create function pg_temp.admit_mint(
  p_use uuid,
  p_feature text default 'meet_room_voice',
  p_revision bigint default 0,
  p_meeting uuid default '76270000-0000-4000-8000-000000000005',
  p_authorizer uuid default '76270000-0000-4000-8000-000000000002'
)
returns text language plpgsql as $$
begin
  -- Replaying this contract on the predecessor exercises the actual
  -- deployed admission. The explicit function assertion covers installation.
  if to_regprocedure('public.admit_meet_workspace_live_key_mint(uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null then
    return public.admit_workspace_ai_provider_key_use(
      p_use,'76270000-0000-4000-8000-000000000004','google',
      '76270000-0000-4000-8000-000000000006',p_revision,
      'meet',p_feature,'76270000-0000-4000-8000-000000000003'
    );
  end if;
  return public.admit_meet_workspace_live_key_mint(
    p_use,'76270000-0000-4000-8000-000000000004',p_meeting,
    '76270000-0000-4000-8000-000000000006',p_revision,p_feature,
    '76270000-0000-4000-8000-000000000003',p_authorizer
  );
end;
$$;

select ok(to_regprocedure('public.admit_meet_workspace_live_key_mint(uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is not null,
  'the scoped Meet mint admission is installed');
select ok(not coalesce(has_function_privilege('anon',
  to_regprocedure('public.admit_meet_workspace_live_key_mint(uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'), 'execute'), false),
  'anon cannot admit Live mints');
select ok(not coalesce(has_function_privilege('authenticated',
  to_regprocedure('public.admit_meet_workspace_live_key_mint(uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'), 'execute'), false),
  'authenticated callers cannot admit Live mints');
select ok(coalesce(has_function_privilege('service_role',
  to_regprocedure('public.admit_meet_workspace_live_key_mint(uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'), 'execute'), false),
  'service role can admit individual workspace-key mints');

set local role service_role;
select pg_temp.admit_mint('76270000-0000-4000-8000-000000000010','meet_live_private') as first_mint \gset
select pg_temp.admit_mint('76270000-0000-4000-8000-000000000010','meet_live_private') as reuse_mint \gset
reset role;

select is(:'first_mint'::text, 'admitted', 'a current member and host authorize the private mint');
select is(:'reuse_mint'::text, 'attempt_used', 'an existing receipt cannot authorize a second mint');

delete from public.workspace_members where ws_id = '76270000-0000-4000-8000-000000000004'
  and user_id = '76270000-0000-4000-8000-000000000003';
select is(pg_temp.admit_mint('76270000-0000-4000-8000-000000000011','meet_live_private'),
  'authority_revoked', 'membership removed after setup blocks a fresh private mint');

insert into public.workspace_members (ws_id, user_id, type) values
  ('76270000-0000-4000-8000-000000000004','76270000-0000-4000-8000-000000000003','MEMBER');
delete from public.workspace_members where ws_id = '76270000-0000-4000-8000-000000000004'
  and user_id = '76270000-0000-4000-8000-000000000002';
insert into public.workspace_members (ws_id, user_id, type) values
  ('76270000-0000-4000-8000-000000000004','76270000-0000-4000-8000-000000000002','GUEST');
select is(pg_temp.admit_mint('76270000-0000-4000-8000-000000000012'),
  'authority_revoked', 'authorizer demotion mid-room blocks the next mint');

delete from public.workspace_members where ws_id = '76270000-0000-4000-8000-000000000004'
  and user_id = '76270000-0000-4000-8000-000000000002';
insert into public.workspace_members (ws_id, user_id, type) values
  ('76270000-0000-4000-8000-000000000004','76270000-0000-4000-8000-000000000002','MEMBER');
select is(pg_temp.admit_mint('76270000-0000-4000-8000-000000000013', p_meeting => gen_random_uuid()),
  'authority_revoked', 'the workspace key cannot be used for a different meeting');
select is(pg_temp.admit_mint('76270000-0000-4000-8000-000000000014',
  p_authorizer => '76270000-0000-4000-8000-000000000001'),
  'authority_revoked', 'a new authorizer cannot inherit a previous selection');

update private.meet_ai_room_settings set credit_source = 'host_workspace', payer_ws_id = null
  where meeting_id = '76270000-0000-4000-8000-000000000005';
select is(pg_temp.admit_mint('76270000-0000-4000-8000-000000000015'),
  'authority_revoked', 'revoking the workspace-key selection blocks another mint');

update private.meet_ai_room_settings set credit_source = 'workspace_key',
  payer_ws_id = '76270000-0000-4000-8000-000000000004'
  where meeting_id = '76270000-0000-4000-8000-000000000005';
select is(pg_temp.admit_mint('76270000-0000-4000-8000-000000000016', p_revision => 1),
  'key_changed', 'the same current role cannot mint a stale credential revision');
select is(pg_temp.admit_mint('76270000-0000-4000-8000-000000000017'),
  'admitted', 'a second authorized upstream dispatch receives a fresh receipt');
select is((select count(*) from private.workspace_ai_provider_key_uses
  where ws_id = '76270000-0000-4000-8000-000000000004'),2::bigint,
  'the two actual mint attempts consume separate slots');

select is(public.admit_workspace_ai_provider_key_use(
  '76270000-0000-4000-8000-000000000010','76270000-0000-4000-8000-000000000004',
  'google','76270000-0000-4000-8000-000000000006',0,'meet','meet_live_private',
  '76270000-0000-4000-8000-000000000003'
), 'admitted', 'deployed callers can still recover their idempotent admission response');

select * from finish();
rollback;
