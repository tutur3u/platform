import assert from 'node:assert/strict';
import { assumeAuthWriterSql } from './auth-admin-session.mjs';

const CERTIFICATE = `E'-----BEGIN CERTIFICATE-----\\nAAAA\\n-----END CERTIFICATE-----'`;

/**
 * A manager's change against a login in progress. Whichever commits first
 * decides, and the other sees its result.
 */
export async function runSsoIssuanceRaces({ contend, createFixture, execute }) {
  const count = (sql) => Number(execute(`select count(*) from ${sql};`));
  const consumed = ({ transaction }) =>
    count(
      `private.sso_transactions where id='${transaction}' and outcome='approved'`
    );
  const activeAddress = ({ client, actor }) =>
    execute(`select email from private.sso_approved_emails where client_id='${client}'
      and user_id='${actor}' and status='active';`);

  for (const approvalFirst of [true, false]) {
    const data = createFixture();
    const { actor, ws, client, consume } = data;
    const address = `${actor}.new@example.test`;
    const change = assumeAuthWriterSql(
      `update auth.users set email='${address}' where id='${actor}';`
    );
    const approve = `select public.sso_approve_email('${ws}','${actor}','${client}','${actor}',1,'${address}');`;
    if (approvalFirst) {
      execute(change);
      // Refused while unapproved, so only the approval can let it through.
      const refused = execute(`do $deny$ begin
        ${consume.replace('select', 'perform')}
        raise exception 'unapproved address consumed';
        exception when insufficient_privilege then
          if sqlerrm <> 'sso_email_review_required' then raise; end if;
      end $deny$;`);
      assert.equal(refused, 'DO');
      await contend('address approval first', approve, consume, null);
    } else {
      await contend(
        'consume before the address changes',
        consume,
        `${change} ${approve}`,
        null
      );
    }
    assert.equal(consumed(data), 1);
    assert.equal(activeAddress(data), address);
  }

  for (const direct of [false, true])
    for (const revokeFirst of [true, false]) {
      const data = createFixture();
      const { actor, ws, client, transaction, consume } = data;
      execute(`select public.sso_register_signing_key('${ws}','${actor}','${client}','race',${CERTIFICATE},now()-interval '1 hour',now()+interval '1 day');
        select public.sso_change_signing_key('${ws}','${actor}','${client}','race',1,'promote');`);
      const key = execute(
        `select id from private.sso_signing_keys where client_id='${client}' and status='active' and revision=2;`
      );
      const finalize = `select public.sso_finalize_issuance('${ws}','${client}','${transaction}','${actor}',2,'${key}',2);`;
      // The function also locks the client; a direct update isolates the lock
      // finalization must take on the key row.
      const revoke = direct
        ? `update private.sso_signing_keys set status='revoked', revoked_at=clock_timestamp(), revision=revision+1 where id='${key}';`
        : `select public.sso_change_signing_key('${ws}','${actor}','${client}','race',2,'revoke');`;
      const label = `key revocation (${direct ? 'row' : 'function'}), ${revokeFirst ? 'revocation' : 'finalization'} first`;
      if (revokeFirst) {
        execute(consume);
        await contend(label, revoke, finalize, /42501:.*sso_forbidden/u);
      } else {
        // One statement batch, so the five-second window cannot run out.
        await contend(label, `${consume} ${finalize}`, revoke, null);
      }
      assert.equal(
        count(`private.sso_audit_events where transaction_id='${transaction}'
          and event_type='issuance.signed'`),
        revokeFirst ? 0 : 1,
        label
      );
      assert.equal(
        execute(
          `select status from private.sso_signing_keys where id='${key}';`
        ),
        'revoked',
        label
      );
    }
  console.log(
    'SSO issuance races: address approval against consume and key revocation against finalization, both orders'
  );
}
