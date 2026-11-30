const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const test = require('node:test');
const { checkPolicy } = require('./meet-emitted-defaults.mjs');
const {
  configOutput,
  identity,
  secretNames,
} = require('./verify-meet-start-output');

for (const MEET_PRODUCTION of ['false', 'true']) {
  test(`checks the authored production Worker vars with MEET_PRODUCTION=${MEET_PRODUCTION}`, () => {
    const script = `import config from './apps/meet/void.config.ts';
      console.log(JSON.stringify(config.cloudflare));`;
    const config = JSON.parse(
      execFileSync('bun', ['--eval', script], {
        cwd: join(__dirname, '../..'),
        env: { ...process.env, MEET_DEPLOYMENT_PROFILE: '', MEET_PRODUCTION },
        encoding: 'utf8',
      })
    );
    assert.equal(config.vars.MEET_CLASSROOM_LIMITS_ENABLED, 'true');
    assert.equal(config.vars.MEET_EDUCATION_ENABLED, 'true');
    assert.equal(config.vars.MEET_AI_DISABLED, 'false');
    assert.equal(config.vars.MEET_EVENT_ROOMS_ENABLED, 'false');
    checkPolicy(config, identity, secretNames, true);
    const broker = config.services.find(
      ({ binding }) => binding === 'AI_PROVIDER_BROKER'
    );
    assert.equal(broker.entrypoint, 'MeetSecrets');
    broker.entrypoint = 'WebSecrets';
    assert.throws(() => checkPolicy(config, identity, secretNames, true), {
      message: 'meet_normalization:inputrelation:services',
    });
    broker.entrypoint = 'MeetSecrets';
    config.vars.UNAPPROVED = 'true';
    assert.throws(() => checkPolicy(config, identity, secretNames, true), {
      message: 'meet_normalization:inputrelation:vars',
    });
  });
}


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
