import assert from 'node:assert/strict';
import test from 'node:test';
import { plantedSecrets } from './web-vinext-hosted-upload-failure.fixture.mjs';
import {
  describeUploadFailure,
  formatUploadFailureLog,
  recordUploadFailure,
  sealUploadFailure,
  SPAWN_ERRNOS,
  spawnErrno,
} from './web-vinext-hosted-upload-failure.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const ALLOWED = [
  'ENOENT',
  'EAGAIN',
  'ENOMEM',
  'EMFILE',
  'ENFILE',
  'E2BIG',
  'EACCES',
  'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
];

test('each allowlisted spawn errno is recorded as itself', () => {
  assert.deepEqual([...SPAWN_ERRNOS], ALLOWED);
  for (const code of ALLOWED) {
    const failure = describeUploadFailure(
      Object.assign(new Error(`spawn failed ${code}`), { code })
    );
    assert.equal(failure.errno, code, code);
    assert.equal(failure.exitCode, null, code);
    assert.match(
      formatUploadFailureLog('api-core', failure),
      new RegExp(` errno=${code}$`, 'u'),
      code
    );
  }
});

test('an unlisted string code is recorded as other', () => {
  for (const code of ['EPERM', 'ECONNRESET', 'enoent', 'ENOENT ', '']) {
    assert.equal(spawnErrno(code), 'other', JSON.stringify(code));
    const failure = describeUploadFailure({ code });
    assert.equal(failure.errno, 'other', JSON.stringify(code));
    assert.match(formatUploadFailureLog('api-core', failure), / errno=other$/u);
  }
});

test('a numeric or missing code keeps the exit code and records no errno', () => {
  const exited = describeUploadFailure({ code: 2 });
  assert.equal(exited.exitCode, 2);
  assert.equal(exited.errno, null);
  assert.match(formatUploadFailureLog('api-core', exited), / errno=none$/u);
  for (const code of [undefined, null, 0, 255, 1.5, {}, ['ENOENT']]) {
    assert.equal(describeUploadFailure({ code }).errno, null, String(code));
  }
  assert.equal(describeUploadFailure({}).errno, null);
});

test('the added signals are recorded and an unlisted signal is not', () => {
  for (const signal of ['SIGTRAP', 'SIGUSR1', 'SIGSYS', 'SIGXCPU']) {
    const failure = describeUploadFailure({ code: null, signal });
    assert.equal(failure.signal, signal, signal);
    assert.match(
      formatUploadFailureLog('api-core', failure),
      new RegExp(` signal=${signal} `, 'u')
    );
  }
  for (const signal of ['SIGUSR2', 'SIGWINCH', 'sigtrap', 'SIGTRAP '])
    assert.equal(describeUploadFailure({ signal }).signal, null, signal);
});

test('the sealer keeps only an allowlisted errno class', () => {
  for (const errno of [...ALLOWED, 'other'])
    assert.equal(sealUploadFailure({ errno }).errno, errno);
  for (const errno of ['EPERM', `ENOENT ${ACCOUNT}`, 'OTHER', 2, null, {}])
    assert.equal(sealUploadFailure({ errno }).errno, null, String(errno));
});

test('no code path, message or stderr text reaches the record, receipt leg or log line', (t) => {
  const { values, fragments } = plantedSecrets(ACCOUNT);
  const secrets = Object.values(values);
  const hostile = [
    `ENOENT: no such file or directory, spawn /home/runner/${ACCOUNT}/bin`,
    `EACCES ${values.token}`,
    values.urlQuery,
  ];
  for (const code of hostile) {
    const error = Object.assign(new Error(secrets.join('\n')), {
      code,
      errno: -2,
      syscall: `spawn ${values.urlCredentials}`,
      path: `/home/runner/${ACCOUNT}/bin/uploader`,
      spawnargs: secrets,
      stderr: `${secrets.join('\n')}\n/home/runner/${ACCOUNT}`,
      stdout: secrets.join('\n'),
      extra: values.token,
    });
    const failure = describeUploadFailure(error);
    assert.equal(failure.errno, 'other', code);
    const forged = { ...failure, errno: code, path: error.path, code };
    const state = { target: { family: 'api-core' }, evidence: {} };
    const lines = [];
    t.mock.method(console, 'error', (...args) => lines.push(args.join(' ')));
    recordUploadFailure(state, { uploadFailure: forged });
    t.mock.restoreAll();
    assert.equal(state.evidence.uploadFailure.errno, null);
    assert.deepEqual(Object.keys(state.evidence.uploadFailure).sort(), [
      'category',
      'cloudflareCodes',
      'errno',
      'exitCode',
      'signal',
      'timedOut',
    ]);
    assert.equal(lines.length, 1);
    const texts = [
      JSON.stringify(failure),
      JSON.stringify(state.evidence),
      formatUploadFailureLog('api-core', failure),
      formatUploadFailureLog('api-core', forged),
      lines[0],
    ];
    for (const text of texts) {
      for (const value of [...secrets, ...fragments, error.path, code])
        assert.equal(text.includes(value), false, `${code}: ${value}`);
      for (const marker of ['/home/runner', 'spawn', 'no such file', '-2'])
        assert.equal(text.includes(marker), false, `${code}: ${marker}`);
    }
    assert.match(lines[0], / errno=none$/u);
  }
});
