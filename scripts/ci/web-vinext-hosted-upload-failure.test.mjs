import assert from 'node:assert/strict';
import test from 'node:test';
import { plantedSecrets } from './web-vinext-hosted-upload-failure.fixture.mjs';
import {
  CLOUDFLARE_CODE_CATEGORIES,
  classifyUploadStderr,
  cloudflareCodes,
  describeUploadFailure,
  formatUploadFailureLog,
  sealUploadFailure,
  UPLOAD_FAILURE_CATEGORIES,
} from './web-vinext-hosted-upload-failure.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const FIELDS = [
  'category',
  'cloudflareCodes',
  'errno',
  'exitCode',
  'signal',
  'timedOut',
];

test('each category classifies a known marker', () => {
  const samples = {
    auth: 'Unable to authenticate request [code: 10001]',
    rate_limit: 'API rate limit exceeded, too many requests',
    size_limit: 'The uploaded Worker exceeded the Worker size limit [10027]',
    startup_error: 'Script startup exceeded CPU time limit [code: 10021]',
    binding_error: 'Binding CRON_CONTROL could not be resolved [10056]',
    network: 'fetch failed: connect ECONNRESET 104.18.0.1:443',
    validation: 'Could not parse your Worker code [code: 10006]',
  };
  for (const category of UPLOAD_FAILURE_CATEGORIES) {
    if (category === 'unclassified') continue;
    assert.equal(classifyUploadStderr(samples[category]), category, category);
  }
  assert.deepEqual(
    Object.keys(samples).sort(),
    UPLOAD_FAILURE_CATEGORIES.filter((c) => c !== 'unclassified').sort()
  );
});

test('markers alone classify without a Cloudflare number', () => {
  assert.equal(classifyUploadStderr('Invalid API Token'), 'auth');
  assert.equal(classifyUploadStderr('Payload Too Large'), 'size_limit');
  assert.equal(
    classifyUploadStderr('Script too large for upload'),
    'size_limit'
  );
  assert.equal(classifyUploadStderr('inherit binding failed'), 'binding_error');
  assert.equal(classifyUploadStderr('ETIMEDOUT'), 'network');
});

test('a Cloudflare number wins over a marker and only mapped numbers count', () => {
  assert.equal(classifyUploadStderr('rate limit [code: 10027]'), 'size_limit');
  assert.deepEqual(
    cloudflareCodes('[12345] [code: 54321] [1234567] [123]'),
    []
  );
  assert.deepEqual(
    cloudflareCodes('[10027] [code: 10027] [10021]'),
    [10027, 10021]
  );
  // Every mapped code is 4-5 digits, and maps into the enum.
  for (const [code, category] of CLOUDFLARE_CODE_CATEGORIES) {
    assert.match(String(code), /^\d{3,5}$/u);
    assert.ok(UPLOAD_FAILURE_CATEGORIES.includes(category));
  }
});

test('unknown text stays unclassified', () => {
  for (const text of ['', 'segfault', 'Error: boom', undefined, null, 42, {}]) {
    assert.equal(classifyUploadStderr(text), 'unclassified');
  }
});

test('exit code, signal and timeout are recorded', () => {
  const exited = Object.assign(new Error('Command failed'), {
    code: 2,
    stderr: '',
  });
  assert.deepEqual(describeUploadFailure(exited), {
    exitCode: 2,
    signal: null,
    timedOut: false,
    category: 'unclassified',
    cloudflareCodes: [],
    errno: null,
  });
  const timedOut = Object.assign(new Error('x'), {
    code: null,
    killed: true,
    signal: 'SIGTERM',
    stderr: '',
  });
  assert.deepEqual(describeUploadFailure(timedOut), {
    exitCode: null,
    signal: 'SIGTERM',
    timedOut: true,
    category: 'unclassified',
    cloudflareCodes: [],
    errno: null,
  });
  const overflow = Object.assign(new Error('x'), {
    code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
    killed: true,
    signal: 'SIGTERM',
  });
  const recorded = describeUploadFailure(overflow);
  assert.equal(recorded.timedOut, false);
  assert.equal(recorded.exitCode, null);
  assert.equal(recorded.signal, 'SIGTERM');
  assert.equal(recorded.errno, 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
});

test('values outside the allowlists are dropped by the sealer', () => {
  assert.equal(sealUploadFailure('text'), null);
  assert.equal(sealUploadFailure(null), null);
  assert.deepEqual(
    sealUploadFailure({
      exitCode: 99999,
      signal: `SIGNAL ${ACCOUNT}`,
      timedOut: 'yes',
      category: `auth ${ACCOUNT}`,
      cloudflareCodes: [99999, '10001', 10001, 10001, `${ACCOUNT}`],
      stderr: ACCOUNT,
      message: ACCOUNT,
    }),
    {
      exitCode: null,
      signal: null,
      timedOut: false,
      category: 'unclassified',
      cloudflareCodes: [10001],
      errno: null,
    }
  );
});

test('stderr, stdout and message text never reach the record or the log line', () => {
  const { values, fragments } = plantedSecrets(ACCOUNT);
  const secrets = Object.values(values);
  const error = Object.assign(new Error(secrets.join('\n')), {
    code: 1,
    signal: null,
    stderr: `${secrets.join('\n')}\nUnable to authenticate request [code: 10001]`,
    stdout: secrets.join('\n'),
    cmd: secrets.join(' '),
    env: { CLOUDFLARE_API_TOKEN: secrets[0] },
  });
  const failure = describeUploadFailure(error);
  const text = JSON.stringify(failure);
  const line = formatUploadFailureLog('api-core', failure);
  assert.deepEqual(Object.keys(failure).sort(), FIELDS);
  assert.equal(failure.category, 'auth');
  for (const secret of secrets) {
    assert.equal(text.includes(secret), false);
    assert.equal(line.includes(secret), false);
  }
  for (const fragment of fragments) {
    assert.equal(text.includes(fragment), false, fragment);
    assert.equal(line.includes(fragment), false, fragment);
  }
  assert.equal(
    line,
    'Vinext upload failure family=api-core exit=1 signal=none timedOut=false category=auth cloudflareCodes=10001 errno=none'
  );
});

test('the log line names the family only when it is a plain family name', () => {
  const failure = describeUploadFailure({ code: 1 });
  assert.match(
    formatUploadFailureLog(`api-core ${ACCOUNT}`, failure),
    /family=family /u
  );
  assert.equal(formatUploadFailureLog('api-core', 'text'), null);
});
