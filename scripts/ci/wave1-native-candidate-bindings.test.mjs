import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertCandidateParity,
  expectedBindingsFromConfig,
} from './wave1-native-candidate.mjs';
import {
  activeSha,
  digestHex,
  mailConfigFixture,
  mailPostAbuseGuardResources,
  mailPreAbuseGuardResources,
  makeActiveVersion,
  makeCandidateVersion,
} from './wave1-native-candidate-test-helper.mjs';
import { sha } from './wave1-native-production-test-helper.mjs';

for (const [label, serviceEnvironment] of [
  ['without service environment', undefined],
  ['with production service environment', 'production'],
  ['with null service environment', null],
]) {
  test(`admitted Mail binding additions (ABUSE_GUARD, ABUSE_GUARD_FAMILIES, TUTURUUU_SERVICE_NAME) pass ${label}`, () => {
    const activeVersion = makeActiveVersion({
      resources: mailPreAbuseGuardResources(),
    });
    const candidate = makeCandidateVersion({
      resources: mailPostAbuseGuardResources({ serviceEnvironment }),
    });
    assertCandidateParity({
      activeVersion,
      candidate,
      expectedSha: sha,
      expectedDigest: digestHex,
      activeSha,
      expectedConfig: mailConfigFixture(),
    });
  });
}

test('admitted var value update, new declared secret, and runtime compatibility delta pass against expectedConfig', () => {
  const expectedConfig = mailConfigFixture();
  expectedConfig.vars.TTR_ONE_ORIGIN_MAIL = 'enforce';
  expectedConfig.secrets.required.push('NEW_DECLARED_SECRET');
  expectedConfig.compatibility_date = '2026-10-25';
  expectedConfig.compatibility_flags = [
    'nodejs_compat',
    'global_fetch_strictly_public',
    'enable_request_signal',
  ];
  const activeVersion = makeActiveVersion({
    resources: mailPreAbuseGuardResources(),
  });
  const candidate = makeCandidateVersion({
    resources: mailPostAbuseGuardResources(),
  });
  candidate.resources.bindings.find(
    (b) => b.name === 'TTR_ONE_ORIGIN_MAIL'
  ).text = 'enforce';
  candidate.resources.bindings.push({
    name: 'NEW_DECLARED_SECRET',
    type: 'secret_text',
  });
  candidate.resources.script_runtime.compatibility_date = '2026-10-25';
  // Cloudflare returns compatibility_flags sorted alphabetically.
  candidate.resources.script_runtime.compatibility_flags = [
    'enable_request_signal',
    'global_fetch_strictly_public',
    'nodejs_compat',
  ];
  assertCandidateParity({
    activeVersion,
    candidate,
    expectedSha: sha,
    expectedDigest: digestHex,
    activeSha,
    expectedConfig,
  });
});

for (const [label, mutate, pattern] of [
  [
    'undeclared extra plain_text binding',
    (c) => {
      c.resources.bindings.push({
        name: 'ROGUE_VAR',
        type: 'plain_text',
        text: '1',
      });
    },
    /binding parity failed/,
  ],
  [
    'undeclared extra service binding',
    (c) => {
      c.resources.bindings.push({
        name: 'ROGUE_SERVICE',
        type: 'service',
        service: 'other-worker',
      });
    },
    /binding parity failed/,
  ],
  [
    'missing required ABUSE_GUARD service binding',
    (c) => {
      c.resources.bindings = c.resources.bindings.filter(
        (b) => b.name !== 'ABUSE_GUARD'
      );
    },
    /binding parity failed/,
  ],
  [
    'missing required TUTURUUU_SERVICE_NAME var',
    (c) => {
      c.resources.bindings = c.resources.bindings.filter(
        (b) => b.name !== 'TUTURUUU_SERVICE_NAME'
      );
    },
    /binding parity failed/,
  ],
  [
    'missing ASSETS binding',
    (c) => {
      c.resources.bindings = c.resources.bindings.filter(
        (b) => b.name !== 'ASSETS'
      );
    },
    /binding parity failed/,
  ],
  [
    'wrong ABUSE_GUARD service target',
    (c) => {
      c.resources.bindings.find((b) => b.name === 'ABUSE_GUARD').service =
        'rogue-abuse-guard';
    },
    /binding parity failed/,
  ],
  [
    'wrong ABUSE_GUARD entrypoint',
    (c) => {
      c.resources.bindings.find((b) => b.name === 'ABUSE_GUARD').entrypoint =
        'WrongEntrypoint';
    },
    /binding parity failed/,
  ],
  [
    'non-production ABUSE_GUARD environment',
    (c) => {
      c.resources.bindings.find((b) => b.name === 'ABUSE_GUARD').environment =
        'staging';
    },
    /binding parity failed/,
  ],
  [
    'extra attribute on ABUSE_GUARD service binding',
    (c) => {
      c.resources.bindings.find(
        (b) => b.name === 'ABUSE_GUARD'
      ).dispatch_namespace = 'evil';
    },
    /binding parity failed/,
  ],
  [
    'mutated ABUSE_GUARD_FAMILIES value',
    (c) => {
      c.resources.bindings.find((b) => b.name === 'ABUSE_GUARD_FAMILIES').text =
        'off';
    },
    /binding parity failed/,
  ],
  [
    'unexpected extra secret_text binding',
    (c) => {
      c.resources.bindings.push({ name: 'ROGUE_SECRET', type: 'secret_text' });
    },
    /binding parity failed/,
  ],
  [
    'dropped active optional secret binding',
    (c) => {
      c.resources.bindings = c.resources.bindings.filter(
        (b) => b.name !== 'AWS_ACCESS_KEY_ID'
      );
    },
    /binding parity failed/,
  ],
  [
    'secret binding mutated to plain_text',
    (c) => {
      const secret = c.resources.bindings.find(
        (b) => b.name === 'SUPABASE_SECRET_KEY'
      );
      secret.type = 'plain_text';
      secret.text = 'exposed';
    },
    /binding parity failed/,
  ],
  [
    'declared var mutated to secret_text',
    (c) => {
      const idx = c.resources.bindings.findIndex(
        (b) => b.name === 'ABUSE_GUARD_FAMILIES'
      );
      c.resources.bindings[idx] = {
        name: 'ABUSE_GUARD_FAMILIES',
        type: 'secret_text',
      };
    },
    /binding parity failed/,
  ],
  [
    'undeclared compatibility_date drift with expectedConfig',
    (c) => {
      c.resources.script_runtime.compatibility_date = '2026-11-01';
    },
    /runtime parity failed/,
  ],
  [
    'undeclared compatibility_flag with expectedConfig',
    (c) => {
      c.resources.script_runtime.compatibility_flags.push('unsafe_eval');
    },
    /runtime parity failed/,
  ],
  [
    'mutated usage_model with expectedConfig',
    (c) => {
      c.resources.script_runtime.usage_model = 'unbound';
    },
    /runtime parity failed/,
  ],
]) {
  test(`expectedConfig parity still fails closed on ${label}`, () => {
    const activeVersion = makeActiveVersion({
      resources: mailPreAbuseGuardResources(),
    });
    const candidate = makeCandidateVersion({
      resources: mailPostAbuseGuardResources(),
    });
    mutate(candidate);
    assert.throws(
      () =>
        assertCandidateParity({
          activeVersion,
          candidate,
          expectedSha: sha,
          expectedDigest: digestHex,
          activeSha,
          expectedConfig: mailConfigFixture(),
        }),
      pattern
    );
  });
}

test('expectedBindingsFromConfig refuses malformed configs and secret/var collisions', () => {
  assert.throws(
    () => expectedBindingsFromConfig(null, Object.create(null)),
    /Expected production config missing/
  );
  const badService = mailConfigFixture();
  badService.services[0].environment = 'staging';
  assert.throws(
    () => expectedBindingsFromConfig(badService, Object.create(null)),
    /Malformed expected config service binding/
  );
  const activeWithCollision = Object.create(null);
  activeWithCollision.TUTURUUU_SERVICE_NAME = {
    name: 'TUTURUUU_SERVICE_NAME',
    type: 'secret_text',
  };
  assert.throws(
    () => expectedBindingsFromConfig(mailConfigFixture(), activeWithCollision),
    /binding parity failed/
  );
});
