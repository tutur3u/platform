// Puts the probe Worker on Cloudflare and removes it. Every call names this
// one Worker; there is no way to pass another name.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKER = 'tuturuuu-chat-sleep-probe';
export const PROBE_ROOT = fileURLToPath(
  new URL('../fixtures/sleep-probe/', import.meta.url)
);
const cf = fileURLToPath(
  new URL('../../node_modules/.bin/cf', import.meta.url)
);

/** The built Worker has its own name and rooms, and no address but its own. */
export function assertProbeBuild(root = PROBE_ROOT) {
  const file = '.cloudflare/output/v1/workers/default/worker.config.json';
  const text = readFileSync(path.join(root, file), 'utf8');
  const config = JSON.parse(text);
  assert.equal(config.name, WORKER);
  assert.equal(config.workersDev, true);
  assert.equal(config.previewUrls, false);
  assert.deepEqual(config.domains ?? [], []);
  assert.deepEqual(config.triggers ?? [], []);
  assert.deepEqual(Object.keys(config.env).sort(), [
    'CHAT_REALTIME_STOPPED',
    'CHAT_REALTIME_TOKEN_SECRET',
    'CONVERSATION',
    'INBOX',
    'PROBE_UNTIL',
  ]);
  for (const [name, room] of [
    ['INBOX', 'ProbeInboxRoom'],
    ['CONVERSATION', 'ProbeConversationRoom'],
  ]) {
    assert.equal(config.env[name].worker, WORKER);
    assert.equal(config.env[name].exportName, room);
  }
  assert.equal(config.limits.cpuMs, 50);
  assert.ok(!text.includes('tuturuuu-chat-realtime'), 'names the real Worker');
}

function client({ accountId, token, request = fetch }) {
  assert.match(accountId ?? '', /^[a-f0-9]{32}$/u, 'CLOUDFLARE_ACCOUNT_ID');
  assert.ok(token, 'CLOUDFLARE_API_TOKEN');
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers`;
  return (pathname, init) =>
    request(`${base}${pathname}`, {
      ...init,
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
}

/** Name and content hash of every Worker in the account, by name. */
async function workers(call) {
  const response = await call('/scripts');
  assert.equal(response.status, 200, 'the Workers could not be listed');
  const { result } = await response.json();
  assert.ok(result.length > 0, 'an empty list proves nothing');
  return result
    .map(({ etag, id }) => ({ etag, id }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

async function exists(call) {
  const { status } = await call(`/scripts/${WORKER}/settings`);
  assert.ok(status === 200 || status === 404, `settings: HTTP ${status}`);
  return status === 200;
}

/** Proves that the name is free, and notes the other Workers in `listFile`. */
export async function noteWorkers({ listFile, ...options }) {
  const call = client(options);
  const before = await workers(call);
  assert.ok(
    !(await exists(call)) && !before.some(({ id }) => id === WORKER),
    `${WORKER} is already there`
  );
  assert.ok(listFile, 'SLEEP_PROBE_LIST');
  writeFileSync(listFile, JSON.stringify(before), { flag: 'wx', mode: 0o600 });
}

export async function deployProbe({ accountId, listFile, token, secret }) {
  assertProbeBuild();
  assert.ok((secret ?? '').length >= 32, 'SLEEP_PROBE_SECRET is too short');
  await noteWorkers({ accountId, listFile, token });
  const folder = mkdtempSync(path.join(tmpdir(), 'sleep-probe-'));
  const secrets = path.join(folder, 'secrets.json');
  try {
    writeFileSync(
      secrets,
      JSON.stringify({
        CHAT_REALTIME_STOPPED: 'false',
        CHAT_REALTIME_TOKEN_SECRET: secret,
      }),
      { mode: 0o600 }
    );
    const { status } = spawnSync(
      cf,
      ['deploy', '--prebuilt', '--no-provision', '--secrets-file', secrets],
      {
        cwd: PROBE_ROOT,
        env: {
          CLOUDFLARE_ACCOUNT_ID: accountId,
          CLOUDFLARE_API_TOKEN: token,
          HOME: folder,
          PATH: process.env.PATH,
        },
        stdio: 'inherit',
      }
    );
    assert.equal(status, 0, 'cf deploy failed');
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
}

/**
 * Deletes the Worker with its rooms, then proves that nothing is left and that
 * the account has the same other Workers as before. Returns those whose content
 * changed since: a release in between does that, this script never.
 */
export async function removeProbe({ listFile, ...options }) {
  const before = JSON.parse(readFileSync(listFile, 'utf8'));
  const call = client(options);
  if (await exists(call)) {
    const { status } = await call(`/scripts/${WORKER}?force=true`, {
      method: 'DELETE',
    });
    assert.equal(status, 200, `delete: HTTP ${status}`);
  }
  assert.ok(!(await exists(call)), `${WORKER} is still there`);
  for (let page = 1; ; page += 1) {
    const response = await call(
      `/durable_objects/namespaces?per_page=100&page=${page}`
    );
    assert.equal(response.status, 200, 'the rooms could not be listed');
    const { result } = await response.json();
    assert.ok(
      !result.some(({ script }) => script === WORKER),
      'rooms of the probe are still there'
    );
    if (result.length < 100) break;
  }
  const after = await workers(call);
  assert.deepEqual(
    after.map(({ id }) => id),
    before.map(({ id }) => id),
    'the other Workers are not the same as before'
  );
  return after
    .filter(({ etag }, i) => etag !== before[i].etag)
    .map((w) => w.id);
}
