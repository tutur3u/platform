// Test fixture: one signed Type Check snapshot of a run on main, and the
// environment of the job that stores it.
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zstdCompressSync } = require('node:zlib');
const { codeDigest, pack } = require('./turbo-snapshot');
const { encode } = require('./turbo-snapshot-transfer');
const { resultsDigest } = require('./turbo-snapshot-writer');

const repo = 'tutur3u/platform';
const event = { repository: { full_name: repo } };
const runId = 52_000_000_000;

function archive() {
  const header = Buffer.alloc(512);
  header.write('out.txt', 0);
  header.write('00000000001', 124);
  header.write('0', 156);
  header.write('ustar\x0000', 257);
  header.fill(32, 148, 156);
  const sum = header.reduce((n, b) => n + b, 0);
  header.write(sum.toString(8).padStart(7, '0') + '\0', 148);
  return zstdCompressSync(Buffer.concat([header, Buffer.alloc(1536)]));
}

function fixture(t, origin = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-writer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const source = path.join(root, 'cache');
  const signed = path.join(root, 'signed');
  fs.mkdirSync(source);
  fs.mkdirSync(signed);
  const entry = 'a'.repeat(16);
  fs.writeFileSync(path.join(source, entry + '.tar.zst'), archive());
  fs.writeFileSync(path.join(source, entry + '-meta.json'), '{}');
  assert.ok(
    pack({
      source,
      target: signed,
      family: 'type-check',
      scope: 'main',
      key: privateKey,
      code: codeDigest(),
      origin: { run: runId, commit: 'a'.repeat(40), ...origin },
    })
  );
  const file = path.join(signed, 'snapshot.json');
  const { body } = encode(signed);
  fs.writeFileSync(file, body);
  const env = {
    GITHUB_REPOSITORY: repo,
    GITHUB_ACTOR: 'author',
    GITHUB_TRIGGERING_ACTOR: 'maintainer',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_WORKFLOW_SHA: 'a'.repeat(40),
    GITHUB_WORKFLOW_REF:
      repo + '/.github/workflows/type-check.yaml@refs/heads/main',
    GITHUB_RUN_ID: String(runId),
    GITHUB_RUN_ATTEMPT: '1',
    RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_TEMP: root,
    GH_TOKEN: 'github-token',
    ACTIONS_ID_TOKEN_REQUEST_URL:
      'https://run.actions.githubusercontent.com/token?api=1',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
    SNAPSHOT_WRITER: 'enabled',
    SNAPSHOT_PUBLIC_KEY: publicKey,
    SNAPSHOT_ACCESS_ID: 'access-id',
    SNAPSHOT_ACCESS_SECRET: 'access-secret',
  };
  const manifest = JSON.parse(JSON.parse(body).index.body);
  return { env, file, body, results: resultsDigest(manifest) };
}

module.exports = { event, fixture, repo, runId };
