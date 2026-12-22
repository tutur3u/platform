import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assumeAuthWriterSql } from './auth-admin-session.mjs';

const CERTIFICATE = (body) =>
  `E'-----BEGIN CERTIFICATE-----\\n${body}\\n-----END CERTIFICATE-----'`;

/**
 * Two managers acting on one client at once. Each change locks the client, so
 * the second one sees the first one's result and is refused or applied on top.
 */
export async function runSsoManagementRaces({
  contend,
  createFixture,
  execute,
}) {
  const { actor: manager, ws, client } = createFixture();
  const other = randomUUID();
  const person = randomUUID();
  const address = `${person}.new@example.test`;
  execute(`${assumeAuthWriterSql(`insert into auth.users(id,email,email_confirmed_at) values
    ('${other}','${other}@example.test',now()),('${person}','${person}@example.test',now());`)}
    insert into public.users(id) values('${other}'),('${person}') on conflict do nothing;
    insert into public.workspace_members(ws_id,user_id,type) values('${ws}','${other}','MEMBER'),('${ws}','${person}','MEMBER');
    insert into public.workspace_default_permissions(ws_id,permission,member_type,enabled)
      values('${ws}','manage_sso_clients','MEMBER',true)
      on conflict(ws_id,member_type,permission) do update set enabled=true;
    select public.sso_assign_person('${ws}','${manager}','${client}','${person}',0,'${person}@example.test');`);
  execute(
    assumeAuthWriterSql(
      `update auth.users set email='${address}' where id='${person}';`
    )
  );
  const count = (sql) => execute(`select count(*) from ${sql};`);

  const approvals = () =>
    Number(
      count(`private.sso_audit_events where client_id='${client}'
        and event_type='email.approved'`)
    );
  const before = approvals();
  const approve = (by) =>
    `select public.sso_approve_email('${ws}','${by}','${client}','${person}',1,'${address}');`;
  await contend(
    'two approvals of one address',
    approve(manager),
    approve(other),
    /22023:.*sso_email_not_approvable/u
  );
  assert.equal(
    count(`private.sso_approved_emails where client_id='${client}'
      and user_id='${person}' and status='active' and email='${address}'
      and approved_by='${manager}'`),
    '1'
  );
  assert.equal(approvals(), before + 1);

  const register = (by, kid) =>
    `select public.sso_register_signing_key('${ws}','${by}','${client}','${kid}',${CERTIFICATE('AAAA')},now()-interval '1 hour',now()+interval '1 day');`;
  const promote = (by, kid) =>
    `select public.sso_change_signing_key('${ws}','${by}','${client}','${kid}',1,'promote');`;
  const keys = () =>
    execute(`select string_agg(kid||':'||status, ',' order by kid)
      from private.sso_signing_keys where client_id='${client}';`);
  await contend(
    'two registrations of one key ID',
    register(manager, 'a'),
    register(other, 'a'),
    /23505:/u
  );
  await contend(
    'two registrations for the last free place',
    register(manager, 'b'),
    register(other, 'c'),
    /40001:.*sso_too_many_keys/u
  );
  assert.equal(keys(), 'a:pending,b:pending');
  await contend(
    'two promotions of one key',
    promote(manager, 'a'),
    promote(other, 'a'),
    /40001:.*sso_revision_conflict/u
  );
  assert.equal(keys(), 'a:active,b:pending');
  execute(register(manager, 'c'));
  await contend(
    'promotions of two keys',
    promote(manager, 'b'),
    promote(other, 'c'),
    null
  );
  assert.equal(keys(), 'a:retiring,b:retiring,c:active');
  console.log(
    'SSO management races: one approval, one registration per place, one active key'
  );
}
