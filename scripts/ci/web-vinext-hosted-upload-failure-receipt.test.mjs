import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { NEXT } from './web-vinext-hosted-provider.fixture.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { plantedSecrets } from './web-vinext-hosted-upload-failure.fixture.mjs';
import {
  ACCOUNT,
  retryUploadFixture,
} from './web-vinext-hosted-upload-hardening.fixture.mjs';

// Values a failed uploader can print. None may reach the receipt or the log.
const { values: POISON, fragments: POISON_FRAGMENTS } = plantedSecrets(ACCOUNT);
const POISON_VALUES = Object.values(POISON);
const FAILURE_FIELDS = [
  'category',
  'cloudflareCodes',
  'errno',
  'exitCode',
  'signal',
  'timedOut',
];

async function failingUploadReceipt(t, failure) {
  const root = mkdtempSync(join(tmpdir(), 'vinext-upload-failure-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fixture = retryUploadFixture(t, {
    sendVersionRequest: false,
    committed: false,
    failure,
  });
  const receiptPath = join(root, 'receipt.json');
  const directory = join(root, 'work');
  mkdirSync(directory, { mode: 0o700 });
  const provider = {
    snapshot: (target) => fixture.provider.snapshot(target),
    upload: (_target, before) => fixture.upload(before),
    assign: async () => assert.fail('must not assign after a failed upload'),
    parity: async () => {},
    verifyActive: async () => {},
    smoke: async () => {},
  };
  const logs = [];
  const sinks = ['log', 'error', 'warn', 'info', 'debug'].map((name) => {
    const original = console[name];
    console[name] = (...args) => logs.push(args.map(String).join(' '));
    return () => {
      console[name] = original;
    };
  });
  // Record and forward: the test runner reports over these streams.
  const stdoutWrite = process.stdout.write;
  const stderrWrite = process.stderr.write;
  process.stdout.write = function (chunk, ...rest) {
    logs.push(String(chunk));
    return stdoutWrite.call(this, chunk, ...rest);
  };
  process.stderr.write = function (chunk, ...rest) {
    logs.push(String(chunk));
    return stderrWrite.call(this, chunk, ...rest);
  };
  try {
    await assert.rejects(
      publishFamilies(
        {
          sha: NEXT,
          runId: '47752817153',
          targets: [fixture.target],
        },
        {
          provider,
          directory,
          receiptPath,
          checkPin: () => {},
          runIdentity: '47753540219',
        }
      )
    );
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
    for (const restore of sinks) restore();
  }
  return {
    text: readFileSync(receiptPath, 'utf8'),
    receipt: JSON.parse(readFileSync(receiptPath, 'utf8')),
    log: logs.join('\n'),
  };
}

test('a failed upload records only exit code, signal, timeout, category and known codes', async (t) => {
  const { receipt, log } = await failingUploadReceipt(t, {
    stdout: 'uploader stdout is never read\n',
    stderr: `✘ [ERROR] A request to the Cloudflare API failed.\n  Unable to authenticate request [code: 10001]\n`,
    exit: 7,
  });
  const evidence = receipt.families.dashboard ?? receipt.families['api-core'];
  assert.equal(evidence.failureCheck, 'upload-command');
  assert.equal(evidence.failurePhase, 'uploading');
  assert.deepEqual(Object.keys(evidence.uploadFailure).sort(), FAILURE_FIELDS);
  assert.deepEqual(evidence.uploadFailure, {
    exitCode: 7,
    signal: null,
    timedOut: false,
    category: 'auth',
    cloudflareCodes: [10001],
    errno: null,
  });
  assert.match(
    log,
    /Vinext upload failure family=\S+ exit=7 signal=none timedOut=false category=auth cloudflareCodes=10001 errno=none$/mu
  );
});

test('a signalled uploader records the signal and no exit code', async (t) => {
  const { receipt } = await failingUploadReceipt(t, {
    stderr: 'killed\n',
    signal: 'SIGKILL',
  });
  const [evidence] = Object.values(receipt.families);
  assert.equal(evidence.uploadFailure.signal, 'SIGKILL');
  assert.equal(evidence.uploadFailure.exitCode, null);
  assert.equal(evidence.uploadFailure.category, 'unclassified');
  assert.equal(evidence.uploadFailure.errno, null);
});

test('a newly listed signal reaches the receipt and the log line', async (t) => {
  const { receipt, log } = await failingUploadReceipt(t, {
    stderr: 'cpu limit\n',
    signal: 'SIGXCPU',
  });
  const [evidence] = Object.values(receipt.families);
  assert.equal(evidence.uploadFailure.signal, 'SIGXCPU');
  assert.equal(evidence.uploadFailure.errno, null);
  assert.match(log, / signal=SIGXCPU .* errno=none$/mu);
});

test('no stderr, stdout or environment value reaches the receipt or the log', async (t) => {
  const stderr = [
    `Authorization: ${POISON.bearer}`,
    `CLOUDFLARE_API_TOKEN=${POISON.token}`,
    `account ${POISON.account}`,
    POISON.urlQuery,
    POISON.urlCredentials,
    POISON.email,
    POISON.hex32,
    POISON.hex64,
    POISON.base64,
    POISON.plain,
    'Unable to authenticate request [code: 10001] [12345] [99999999]',
  ].join('\n');
  const { text, receipt, log } = await failingUploadReceipt(t, {
    stdout: stderr,
    stderr,
    exit: 1,
  });
  for (const value of POISON_VALUES) {
    assert.equal(text.includes(value), false, `receipt leaked ${value}`);
    assert.equal(log.includes(value), false, `log leaked ${value}`);
  }
  // Fragments catch a partial copy, such as a truncated or re-encoded value.
  for (const fragment of POISON_FRAGMENTS) {
    assert.equal(text.includes(fragment), false, `receipt has ${fragment}`);
    assert.equal(log.includes(fragment), false, `log has ${fragment}`);
  }
  const [evidence] = Object.values(receipt.families);
  assert.deepEqual(Object.keys(evidence.uploadFailure).sort(), FAILURE_FIELDS);
  // Unlisted numbers are not recorded, only the known Cloudflare code.
  assert.deepEqual(evidence.uploadFailure.cloudflareCodes, [10001]);
});

test('stderr text with no known marker stays unclassified', async (t) => {
  const { receipt } = await failingUploadReceipt(t, {
    stderr: `something nobody has seen before ${POISON.plain}\n`,
    exit: 3,
  });
  const [evidence] = Object.values(receipt.families);
  assert.equal(evidence.uploadFailure.category, 'unclassified');
  assert.deepEqual(evidence.uploadFailure.cloudflareCodes, []);
  assert.equal(evidence.uploadFailure.exitCode, 3);
});

test('a reconciled upload and the success path carry no failure record', async (t) => {
  const f = retryUploadFixture(t, { committed: true, retryOnFailure: true });
  const before = await f.provider.snapshot(f.target);
  const uploaded = await f.upload(before);
  assert.equal(uploaded.id, f.candidate.id);
  assert.equal('uploadFailure' in uploaded, false);
});
