import { assumeAuthWriterSql } from './auth-admin-session.mjs';

const id = (n) => `00000000-0000-4000-8000-0000000094${n}`;
const PERSISTENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent';
const EMAIL = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
const WS = id('00');
const MANAGER = id('01');
/** Approved, then changes address while the schema is rolled back. */
const CHANGED = id('02');
/** Unconfirmed when named; confirms while the schema is rolled back. */
const LATE = id('03');
/** Named while the schema is rolled back. */
const BETWEEN = id('04');
/** Named, never confirmed. */
const UNCONFIRMED = id('05');
/** A member nobody named. */
const UNNAMED = id('06');
const PEOPLE = [MANAGER, CHANGED, LATE, BETWEEN, UNCONFIRMED, UNNAMED];
const EMAIL_CLIENT = `(select id from private.sso_clients where ws_id='${WS}' and display_name='Email')`;
const PERSISTENT_CLIENT = `(select id from private.sso_clients where ws_id='${WS}' and display_name='Persistent')`;

const check = (name, sql) => ({
  name,
  sql: `select 'rehearsal:${name}:' || coalesce((${sql})::text, 'null');`,
});
const approved = (client, person) =>
  `private.sso_email_approved('${WS}', ${client}, '${person}')`;
const assign = (client, person) =>
  `select public.sso_set_assignment('${WS}', ${client}, '${MANAGER}', '${person}', 0, true);`;

/**
 * One transaction over clients that were in use: roll the pilot migration
 * back, change people and addresses under the earlier schema, reapply it, then
 * apply it once more as if its table had never existed. `role` runs both
 * files; it is the role production uses.
 */
export function pilotReadinessRehearsal({ rollback, migration, role }) {
  const asRole = (sql) =>
    `set constraints all immediate;\nset local role ${role};\n${sql}\nreset role;`;
  const email = check(
    'email client disabled and persistent',
    `select not c.enabled and c.policy_revision = 3 and s.name_id_format = '${PERSISTENT}'
      from private.sso_clients c join private.sso_saml_clients s on s.client_id = c.id
      where c.id = ${EMAIL_CLIENT}`
  );
  const steps = [
    `${assumeAuthWriterSql(`insert into auth.users(id, email, email_confirmed_at) values
      ${PEOPLE.map(
        (person, i) =>
          `('${person}', 'rehearsal${i}@example.test', ${[LATE, UNCONFIRMED].includes(person) ? 'null' : 'now()'})`
      ).join(', ')};`)}
    insert into public.users(id) values ${PEOPLE.map((person) => `('${person}')`).join(', ')} on conflict do nothing;
    insert into public.workspaces(id, name, personal, creator_id) values ('${WS}', 'SSO rehearsal', false, '${MANAGER}');
    insert into public.workspace_members(ws_id, user_id, type)
      select '${WS}', p, 'MEMBER' from unnest(array['${PEOPLE.slice(1).join("','")}']::uuid[]) p;
    ${[
      ['Email', EMAIL],
      ['Persistent', PERSISTENT],
    ]
      .map(
        ([name, format]) =>
          `select public.sso_set_client_enabled('${WS}', '${MANAGER}', (public.sso_save_saml_client('${WS}', '${MANAGER}', 0,
            '${name}', array['example.test'], 'urn:rehearsal:${name}', 'https://sp.example.test/${name}', 'unsigned',
            null, false, null, '${format}')->>'id')::uuid, 1, true);`
      )
      .join('\n')}
    ${[CHANGED, LATE, UNCONFIRMED].map((person) => assign(EMAIL_CLIENT, person)).join('\n')}
    ${assign(PERSISTENT_CLIENT, CHANGED)}`,
    check('approved at assignment', approved(EMAIL_CLIENT, CHANGED)),
    asRole(rollback),
    email,
    check(
      'persistent client untouched',
      `select enabled and policy_revision = 2 from private.sso_clients where id = ${PERSISTENT_CLIENT}`
    ),
    check(
      'approved addresses kept',
      `select count(*) = 2 from private.sso_approved_emails where ws_id = '${WS}' and status = 'active'`
    ),
    assumeAuthWriterSql(
      `update auth.users set email = 'changed@example.test' where id = '${CHANGED}';
      update auth.users set email_confirmed_at = now() where id = '${LATE}';`
    ),
    assign(EMAIL_CLIENT, BETWEEN),
    asRole(migration),
    check(
      'reapply approves nobody',
      `not (${[
        approved(EMAIL_CLIENT, CHANGED),
        approved(PERSISTENT_CLIENT, CHANGED),
        approved(EMAIL_CLIENT, LATE),
        approved(EMAIL_CLIENT, BETWEEN),
      ].join(' or ')})`
    ),
    check(
      'reapply creates subjects',
      `select count(*) = 1 from private.sso_subjects where user_id = '${BETWEEN}'`
    ),
    `select public.sso_approve_email('${WS}', '${MANAGER}', ${EMAIL_CLIENT}, '${CHANGED}', 1, 'changed@example.test');
    select public.sso_approve_email('${WS}', '${MANAGER}', ${EMAIL_CLIENT}, '${BETWEEN}', 0, 'rehearsal3@example.test');`,
    check(
      'a manager approves after the reapply',
      `${approved(EMAIL_CLIENT, CHANGED)} and ${approved(EMAIL_CLIENT, BETWEEN)}`
    ),
    asRole(`${rollback}\ndrop table private.sso_approved_emails;`),
    asRole(migration),
    check(
      'first apply approves people already named',
      `select array_agg(user_id order by user_id) = array['${CHANGED}','${LATE}','${BETWEEN}']::uuid[]
        and bool_and(approved_by = '${MANAGER}' and status = 'active' and revision = 1)
        from private.sso_approved_emails where client_id = ${EMAIL_CLIENT}`
    ),
    check(
      'first apply reads the current address',
      `${approved(EMAIL_CLIENT, CHANGED)} and ${approved(EMAIL_CLIENT, LATE)}
        and ${approved(EMAIL_CLIENT, UNCONFIRMED)} is false and ${approved(EMAIL_CLIENT, UNNAMED)} is false`
    ),
    check(
      'direct access stays closed',
      `select bool_and(not has_table_privilege(r, 'private.sso_approved_emails', 'SELECT,INSERT,UPDATE,DELETE'))
        from unnest(array['anon','authenticated','service_role','sso_signer']) r`
    ),
  ];
  return {
    checks: steps.filter((step) => typeof step !== 'string').map((s) => s.name),
    sql: `begin;\n${steps
      .map((step) => (typeof step === 'string' ? step : step.sql))
      .join('\n')}\nrollback;\n`,
  };
}

/** Throws unless every named check printed true. */
export function assertRehearsal(output, checks) {
  const lines = new Set(output.split('\n'));
  for (const name of checks)
    if (!lines.has(`rehearsal:${name}:true`))
      throw new Error(`SSO rehearsal check failed: ${name}`);
}
