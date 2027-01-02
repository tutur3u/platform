import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { address, inputPin } from './stable-intake.mjs';
import { binding, cleanupBoth } from './stable-job.mjs';

test('bearer audiences are exact HTTPS origins', () => {
  const origin = 'https://scheduler.example';
  assert.equal(address(origin, '/v1/stable/42/package').origin, origin);
  for (const value of [
    'https://scheduler.example.other/',
    '//other.example',
    'https://example@ scheduler.example',
    'https://user@scheduler.example',
    '/path#fragment',
  ])
    assert.throws(() => address(origin, value));
  for (const value of [
    'http://scheduler.example',
    origin + '/v1',
    origin + '?token',
  ])
    assert.throws(() => address(value, '/'));
});

test('immutable encrypted and decrypted input pins are independently required', () => {
  const pin = {
    sha256: 'a'.repeat(64),
    plainSha256: 'b'.repeat(64),
    size: 201,
    plainSize: 1,
  };
  inputPin(pin);
  for (const field of Object.keys(pin))
    assert.throws(() => inputPin({ ...pin, [field]: undefined }));
  assert.throws(() => inputPin({ ...pin, plainSha256: pin.sha256 }));
  assert.throws(() => inputPin({ ...pin, plainSize: pin.size }));
});

test('the same reservation, source and Nightly must cross jobs', () => {
  const selection = {
    slot: 'wed',
    stable: {
      sha: 'a',
      build: '10102',
      version: '1.1.2',
      checkpointSha256: 'c',
      engineSha256: 'e',
    },
    nightly: { version: '1.1.27010501', artifactSha256: 'zip' },
  };
  const reservation = { id: 'a'.repeat(64), run: '42' };
  const pin = binding(selection, reservation);
  const local = {
    ...reservation,
    signer: 'm3-pro',
    certificateSha256: 'A'.repeat(64),
  };
  assert.notEqual(binding(selection, local), pin);
  assert.notEqual(
    binding(selection, local),
    binding(selection, { ...local, signer: 'm4' })
  );
  assert.notEqual(
    binding(selection, local),
    binding(selection, { ...local, certificateSha256: 'B'.repeat(64) })
  );
  for (const item of ['nightly', 'stable'])
    for (const key of Object.keys(selection[item])) {
      const changed = structuredClone(selection);
      changed[item][key] += 'x';
      assert.notEqual(binding(changed, reservation), pin);
    }
  assert.notEqual(binding(selection, { ...reservation, run: '43' }), pin);
  assert.notEqual(
    binding(selection, { ...reservation, id: 'b'.repeat(64) }),
    pin
  );
});

test('both cleanup actions run and either failure stops proof', () => {
  for (const failure of [0, 1, 2]) {
    const calls = [];
    const action = (i) => () => {
      calls.push(i);
      if (i === failure || failure === 2) throw Error('cleanup');
    };
    assert.throws(() => cleanupBoth(action(0), action(1)), AggregateError);
    assert.deepEqual(calls, [0, 1]);
  }
});

test('weekly jobs use protected hosted runners and encrypted artifact ids only', () => {
  const yaml = readFileSync(
    new URL(
      '../../.github/workflows/desktop-stable-promotion.yaml',
      import.meta.url
    ),
    'utf8'
  );
  assert.doesNotMatch(
    yaml,
    /workflow_dispatch|self-hosted|contents: write|pull_request/u
  );
  assert.equal(yaml.match(/id-token: write/gu).length, 5);
  assert.equal(yaml.match(/artifact-ids:/gu).length, 3);
  assert.equal(yaml.match(/path: .*payload\.age/gu).length, 2);
  const [before, after] = yaml.split('\n  sign:\n');
  const [sign, rest] = after.split('\n  installed:\n');
  assert.doesNotMatch(
    before + rest,
    /CERTIFICATE|CANARY_SIGNING_AGE_KEY|APP_STORE_CONNECT/u
  );
  assert.match(sign, /environment: desktop-beta/u);
  assert.doesNotMatch(sign, /STABLE_CHECK_AGE_KEY/u);
  assert.equal(rest.match(/if: always\(\)/gu).length, 2);
  assert.match(rest, /needs: \[prepare, sign, installed\]/u);
});
