import assert from 'node:assert/strict';

/**
 * A sign-in that goes on with an earlier approval, against a second decision
 * and against a manager's change. Whichever commits first decides.
 */
export async function runSsoRememberedRaces({
  contend,
  createFixture,
  execute,
}) {
  const CLAIMS = "repeat('d',64)";
  const decide = ({ ws, client, actor }, transaction, remembered) =>
    `select public.sso_record_consent('${ws}','${client}','${transaction}','${actor}',repeat('b',64),repeat('c',64),2,true,${CLAIMS},${remembered});`;
  /** A person who allowed the client in this session and signs in again. */
  function returning() {
    const data = createFixture({ decided: false });
    const { actor, ws, client, transaction } = data;
    execute(decide(data, transaction, false));
    const next = execute(
      `select (public.sso_create_transaction('${ws}','${client}',2,'_next',encode(extensions.digest('next-${actor}','sha256'),'hex'),repeat('b',64),null,'https://sp.example.test/acs',clock_timestamp()+interval '4 minutes',true)).id;`
    );
    return {
      ...data,
      next,
      goOn: decide(data, next, true),
      consume: `select public.sso_consume_transaction('${ws}','${client}','${next}','${actor}',repeat('b',64),repeat('c',64),2);`,
    };
  }
  const receipts = ({ next }) =>
    execute(
      `select count(*)||':'||coalesce(bool_and(remembered)::text,'none') from private.sso_disclosure_grants where transaction_id='${next}';`
    );
  const events = ({ next }) =>
    execute(
      `select count(*) from private.sso_audit_events where transaction_id='${next}' and event_type like 'consent.%';`
    );

  const twice = returning();
  await contend(
    'two continuations of one sign-in',
    twice.goOn,
    twice.goOn,
    /PT409:.*sso_consent_recorded/u
  );
  assert.equal(receipts(twice), '1:true');
  assert.equal(events(twice), '1');
  execute(twice.consume);

  const changes = {
    'removing the person': ({ ws, client, actor }) =>
      `select public.sso_set_assignment('${ws}','${client}','${actor}','${actor}',1,false);`,
    'disabling the client': ({ ws, client, actor }) =>
      `select public.sso_set_client_enabled('${ws}','${actor}','${client}',2,false);`,
  };
  for (const [kind, change] of Object.entries(changes))
    for (const changeFirst of [true, false]) {
      const data = returning();
      const label = `${kind}, ${changeFirst ? 'change' : 'continuation'} first`;
      await contend(
        label,
        changeFirst ? change(data) : data.goOn,
        changeFirst ? data.goOn : change(data),
        changeFirst ? /42501:.*sso_forbidden/u : null
      );
      assert.equal(receipts(data), changeFirst ? '0:none' : '1:true', label);
      assert.equal(events(data), changeFirst ? '0' : '1', label);
      // Recorded in time or not, the changed sign-in is never completed.
      const denied = execute(`do $deny$ begin
        ${data.consume.replace('select', 'perform')}
        raise exception 'consumed after the change';
        exception when insufficient_privilege then
          if sqlerrm <> 'sso_forbidden' then raise; end if;
      end $deny$;`);
      assert.equal(denied, 'DO', label);
    }
  console.log(
    'SSO remembered races: one continuation per sign-in; removal and disabling, both orders'
  );
}
