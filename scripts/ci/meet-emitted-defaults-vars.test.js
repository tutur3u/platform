const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const test = require('node:test');
const { checkPolicy } = require('./meet-emitted-defaults.mjs');
const { configOutput } = require('./verify-meet-start-output');

for (const MEET_PRODUCTION of ['false', 'true']) {
  test(`checks the authored production Worker vars with MEET_PRODUCTION=${MEET_PRODUCTION}`, () => {
    const script = `import config from './apps/meet/void.config.ts';
      const { identity, secretNames } = require('./scripts/ci/verify-meet-start-output.js');
      console.log(JSON.stringify({ config: config.cloudflare, identity, secretNames }));`;
    const {
      config,
      identity: expected,
      secretNames: secrets,
    } = JSON.parse(
      execFileSync('bun', ['--eval', script], {
        cwd: join(__dirname, '../..'),
        env: {
          ...process.env,
          AI_BYOK_ENABLED: '',
          MEET_DEPLOYMENT_PROFILE: '',
          MEET_PRODUCTION,
          MEET_ROOM_VOICE_ENABLED: 'true',
        },
        encoding: 'utf8',
      })
    );
    assert.equal(config.vars.MEET_CLASSROOM_LIMITS_ENABLED, 'true');
    assert.equal(config.vars.MEET_EDUCATION_ENABLED, 'true');
    assert.equal(config.vars.MEET_AI_DISABLED, 'false');
    assert.equal(Object.hasOwn(config.vars, 'AI_BYOK_ENABLED'), false);
    assert.equal(config.vars.MEET_EVENT_ROOMS_ENABLED, 'false');
    assert.equal(config.vars.MEET_ROOM_VOICE_ENABLED, 'true');
    checkPolicy(config, expected, secrets, true);
    config.observability.logs.invocation_logs = true;
    assert.throws(() => checkPolicy(config, expected, secrets, true), {
      message: 'meet_normalization:inputrelation:observability',
    });
    config.observability.logs.invocation_logs = false;
    assert.deepEqual(
      config.services.map(({ binding }) => binding),
      ['WORKER_SELF_REFERENCE', 'ABUSE_GUARD']
    );
    config.services[1].entrypoint = 'UnexpectedEntrypoint';
    assert.throws(() => checkPolicy(config, expected, secrets, true), {
      message: 'meet_normalization:inputrelation:services',
    });
    config.services[1].entrypoint = 'AbuseGuardEntrypoint';
    config.vars.UNAPPROVED = 'true';
    assert.throws(() => checkPolicy(config, expected, secrets, true), {
      message: 'meet_normalization:inputrelation:vars',
    });
  });
}

test('the opt-in Meet binding and verifier agree on the broker entrypoint', () => {
  const script = `import config from './apps/meet/void.config.ts';
    const { checkPolicy } = require('./scripts/ci/meet-emitted-defaults.mjs');
    const { identity, secretNames } = require('./scripts/ci/verify-meet-start-output.js');
    const { appBindings } = require('./scripts/ci/meet-native-profile.mjs');
    const { createAbuseGuardStub } = require('./scripts/ci/meet-native-abuse-guard-stub.mjs');
    checkPolicy(config.cloudflare, identity, secretNames, true);
    const bindings = appBindings('0'.repeat(72), createAbuseGuardStub().binding);
    const reply = await bindings.AI_PROVIDER_BROKER.fetcher();
    console.log(JSON.stringify({
      config: config.cloudflare,
      fixtureFlag: bindings.AI_BYOK_ENABLED,
      brokerStatus: reply.status
    }));`;
  const { config, fixtureFlag, brokerStatus } = JSON.parse(
    execFileSync('bun', ['--eval', script], {
      cwd: join(__dirname, '../..'),
      env: {
        ...process.env,
        AI_BYOK_ENABLED: 'true',
        MEET_DEPLOYMENT_PROFILE: '',
        MEET_ROOM_VOICE_ENABLED: 'false',
      },
      encoding: 'utf8',
    })
  );
  assert.equal(brokerStatus, 503);
  assert.equal(config.vars.AI_BYOK_ENABLED, 'true');
  assert.equal(fixtureFlag, 'true');
  assert.equal(config.vars.MEET_ROOM_VOICE_ENABLED, 'false');
  assert.deepEqual(
    config.services.find(({ binding }) => binding === 'AI_PROVIDER_BROKER'),
    {
      binding: 'AI_PROVIDER_BROKER',
      service: 'tuturuuu-workspace-secrets',
      entrypoint: 'MeetSecrets',
    }
  );
});

test('Meet config output rejects control characters in artifact filenames', () => {
  assert.equal(
    configOutput('dist/valid config.json'),
    'config=dist/valid config.json\n'
  );
  for (const character of ['\r', '\n', '\t', '\u0000', '\u0085', '\u2028']) {
    assert.throws(
      () => configOutput(`dist/hostile${character}config.json`),
      /Invalid Meet config output path/
    );
  }
});
