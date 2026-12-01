import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { setup, sha } from './wave1-native-production-test-helper.mjs';
import { uploadArtifact } from './wave1-native-publish.mjs';
import {
  NativeUploadError,
  PUBLICATION_FAILURE_REASONS,
  ProductionPublicationError,
  productionFailureMessage,
} from './wave1-native-upload-error.mjs';
import { UploadLimitsError } from './wave1-native-upload-limits.mjs';

test('upload failure exposes only numeric exit, signal and CF code metadata', async (t) => {
  const { appRoot, env } = setup(t);
  const secret = [
    'cf_secr',
    'et_fixt',
    'ure_9b2',
    '86d92_N',
    'EVER_LO',
    'G',
  ].join('');
  const failure = Object.assign(new Error(`Authorization: Bearer ${secret}`), {
    status: 1,
    signal: 'SIGTERM',
    stderr: Buffer.from(
      `Authorization: Bearer ${secret}\nAPI failed [code: 10021]`
    ),
    stdout: Buffer.from(`Secret binding: ${secret}`),
  });
  await assert.rejects(
    uploadArtifact({
      env: { RUNNER_TEMP: env.RUNNER_TEMP },
      appRoot,
      app: 'calendar',
      environment: 'production',
      config: join(appRoot, 'dist/wave1/wrangler.json'),
      sha,
      digest: 'b'.repeat(64),
      cfToken: secret,
      p: {
        name: 'tuturuuu-calendar',
        accountId: 'c'.repeat(32),
      },
      exec: (_command, args) => {
        if (!args.includes('--dry-run')) throw failure;
      },
    }),
    (error) => {
      assert.deepEqual(error.uploadFailure, {
        exitCode: 1,
        signal: 'SIGTERM',
        cfCode: 10021,
        cfErrors: [{ code: 10021, message: 'API failed' }],
      });
      assert.equal(JSON.stringify(error).includes(secret), false);
      assert.equal(error.message.includes(secret), false);
      const logs = [];
      const log = (line) => logs.push(line);
      log(productionFailureMessage(error));
      assert.equal(logs.join('\n').includes(secret), false);
      assert.match(logs[0], /"cfCode":10021/u);
      assert.equal(error.cause, undefined);
      return true;
    }
  );
});

test('an ERROR headline redacts embedded credentials and retains one bounded line', () => {
  const known = 'short-private-value';
  const secrets = [
    known,
    ['cf_fixt', 'ure_tok', 'en_0123', '456789a', 'bcdef'].join(''),
    'low-secret',
    'user:pass',
  ];
  const error = new NativeUploadError(
    {
      status: 1,
      stderr: `[ERROR] Rejected ${known} Bearer ${secrets[1]} api_key=low-secret https://user:pass@example.com/path ${'x'.repeat(400)}\nSecret second line`,
    },
    [known]
  );
  assert.ok(error.uploadFailure.headline.length <= 300);
  assert.equal(error.uploadFailure.headline.includes('\n'), false);
  assert.equal(error.uploadFailure.headline.includes('second line'), false);
  for (const secret of secrets) {
    assert.equal(JSON.stringify(error).includes(secret), false);
    assert.equal(productionFailureMessage(error).includes(secret), false);
  }
  assert.match(error.uploadFailure.headline, /Rejected/u);
});

test('provider messages retain the code but redact an embedded secret', () => {
  const secret = ['sb_secr', 'et_fixt', 'ure_012', '3456789', 'abcdef'].join(
    ''
  );
  const error = new NativeUploadError({
    stderr: `Binding token=${secret} rejected [code: 10021]`,
  });
  assert.equal(error.uploadFailure.cfErrors[0].code, 10021);
  assert.equal(JSON.stringify(error).includes(secret), false);
  assert.equal(productionFailureMessage(error).includes(secret), false);
  assert.equal(error.uploadFailure.headline, undefined);
});

test('structured provider pairs are bounded and sanitize embedded secrets', () => {
  const secret = ['sb_secr', 'et_fixt', 'ure_012', '3456789', 'abcdef'].join(
    ''
  );
  const error = new NativeUploadError({
    stderr: JSON.stringify({
      errors: Array.from({ length: 12 }, () => ({
        code: 10021,
        message: `Invalid key=${secret}\nretry`,
      })),
      unrelatedSecret: secret,
    }),
  });
  assert.equal(error.uploadFailure.cfErrors.length, 8);
  assert.equal(JSON.stringify(error).includes(secret), false);
  assert.ok(
    error.uploadFailure.cfErrors.every((e) => !e.message.includes('\n'))
  );
});

test('quoted credential fields are redacted inside ERROR headlines', () => {
  for (const field of ['api_key', 'apiToken', 'password']) {
    const secret = 'short-key';
    const error = new NativeUploadError({
      stderr: `[ERROR] {"${field}":"${secret}"}`,
    });
    assert.equal(JSON.stringify(error).includes(secret), false);
    assert.equal(productionFailureMessage(error).includes(secret), false);
  }
});

test('unrecognized fields and conflicting numeric codes are not retained', () => {
  const secret = ['cf_secr', 'et_fixt', 'ure_UNR', 'ECOGNIZ', 'ED'].join('');
  const error = new NativeUploadError({
    status: secret,
    signal: secret,
    stderr: `${secret}\n[code: 10021]\n[code: 10000]`,
    stdout: secret,
    message: secret,
    cause: new Error(secret),
  });
  assert.deepEqual(error.uploadFailure, {
    exitCode: null,
    signal: null,
    cfCode: null,
  });
  assert.equal(JSON.stringify(error).includes(secret), false);
  assert.equal(productionFailureMessage(error).includes(secret), false);
  assert.equal(
    productionFailureMessage(new Error(secret)).includes(secret),
    false
  );
});

test('credential-free dry-run reports a plain launcher error without a provider code', () => {
  const stderr =
    "error: Could not find an existing 'cf' binary to run. Stopping because --no-install was passed.";
  const error = new NativeUploadError(
    { status: 1, stderr: Buffer.from(`\x1b[31m${stderr}\x1b[0m\n`) },
    [],
    { dryRun: true }
  );
  assert.deepEqual(error.uploadFailure, {
    exitCode: 1,
    signal: null,
    cfCode: null,
    headline: stderr,
  });
});

test('credential-free dry-run reports a missing executable when stderr is empty', () => {
  const error = new NativeUploadError({ code: 'ENOENT' }, [], { dryRun: true });
  assert.equal(error.uploadFailure.headline, 'cf subprocess error: ENOENT');
});

test('a refusal names its authored assertion but never a generated one', () => {
  const secret = ['cf_secr', 'et_fixt', 'ure_refusal'].join('');
  const authored = (() => {
    try {
      assert.deepEqual(
        [{ id: secret }],
        [],
        'Worker already has a route; use the release owner'
      );
    } catch (error) {
      return error;
    }
  })();
  assert.equal(
    productionFailureMessage(authored).endsWith(
      '; refusal="Worker already has a route; use the release owner"'
    ),
    true
  );
  assert.equal(productionFailureMessage(authored).includes(secret), false);

  const generated = (() => {
    try {
      assert.equal(secret, 'expected');
    } catch (error) {
      return error;
    }
  })();
  assert.equal(generated.generatedMessage, true);
  assert.equal(productionFailureMessage(generated).includes(secret), false);
  assert.equal(productionFailureMessage(generated).includes('refusal='), false);

  const multiline = Object.assign(new Error(`first line\n${secret}`), {
    code: 'ERR_ASSERTION',
    generatedMessage: false,
  });
  assert.equal(productionFailureMessage(multiline).includes(secret), false);
  assert.equal(
    productionFailureMessage(new Error(secret)).includes(secret),
    false
  );

  const observation = Object.assign(
    new Error(
      'Required control-plane observation failed (403): GET api.github.com/repos/o/r/actions/runs/1/jobs'
    ),
    { code: 'ERR_ASSERTION', generatedMessage: false }
  );
  assert.equal(
    productionFailureMessage(observation).endsWith(
      '; refusal="Required control-plane observation failed (403)"'
    ),
    true
  );
  const withPath = Object.assign(new Error('Unexpected host example.com/x'), {
    code: 'ERR_ASSERTION',
    generatedMessage: false,
  });
  assert.equal(productionFailureMessage(withPath).includes('refusal='), false);
});

test('classified publication errors format stable uploadFailure reasons without leaking arbitrary values', () => {
  const secret = ['cf_secr', 'et_fixt', 'ure_CLASS', 'IFIED'].join('');
  const sha = 'a'.repeat(40);
  const older = 'b'.repeat(40);
  const healthTimeout = new ProductionPublicationError(
    'Production health gate failed (stale); rolled back to deployment d1',
    {
      reason: PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT,
      phase: 'health',
      attempts: 12,
      expected: sha,
      observed: {
        'https://mail.tuturuuu.com/api/build-info': sha,
        'https://tuturuuu.com/mail/api/build-info': older,
        'https://evil.example/api/build-info': secret,
        'https://apps.tuturuuu.com/api/build-info': secret,
      },
      rollbackState: 'restored',
    }
  );
  assert.match(
    healthTimeout.message,
    /uploadFailure=health-propagation-timeout/
  );
  const rendered = productionFailureMessage(healthTimeout);
  assert.match(rendered, /uploadFailure=health-propagation-timeout/);
  assert.match(rendered, /attempts=12/);
  assert.match(rendered, new RegExp(`expected=${sha}`));
  assert.match(rendered, /rollback=restored/);
  assert.equal(rendered.includes(secret), false);
  assert.equal(rendered.includes('evil.example'), false);
  assert.equal(
    healthTimeout.uploadFailure.observed[
      'https://apps.tuturuuu.com/api/build-info'
    ],
    'invalid-commit'
  );

  const smoke = new ProductionPublicationError('Staged smoke failed', {
    reason: PUBLICATION_FAILURE_REASONS.SMOKE_FAILED,
    phase: 'smoke',
    rollbackState: 'restored',
  });
  assert.match(productionFailureMessage(smoke), /uploadFailure=smoke-failed/);

  const limits = new UploadLimitsError({}, ['script bytes 99 > 10']);
  assert.match(
    productionFailureMessage(limits),
    /uploadFailure=upload-refused/
  );

  const unknownReason = new ProductionPublicationError('Other', {
    reason: secret,
  });
  assert.equal(
    unknownReason.uploadFailure.reason,
    PUBLICATION_FAILURE_REASONS.UPLOAD_REFUSED
  );
  assert.equal(productionFailureMessage(unknownReason).includes(secret), false);

  const leaky = new ProductionPublicationError(
    `Failed\x1b[31m\nhttps://user:pass@evil.example/cb?token=${secret} Bearer ${secret} api_key=${secret}`,
    { reason: PUBLICATION_FAILURE_REASONS.SMOKE_FAILED, phase: 'smoke' }
  );
  assert.equal(leaky.message.includes('\n'), false);
  assert.equal(leaky.message.includes('\x1b'), false);
  assert.equal(leaky.message.includes(secret), false);
  assert.equal(leaky.message.includes('user:pass'), false);
});
