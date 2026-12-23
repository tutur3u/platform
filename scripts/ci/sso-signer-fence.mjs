import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Reads or sets the signer's stop fence from the protected GitHub environment.
// The signer has no public address, so this calls `ControlEntry` over a remote
// service binding; cf 1.0.0 has no equivalent command.
//
// Usage: SSO_SIGNER_FENCE_ACTION=read|running|stopped SSO_SIGNER_FENCE_REASON=...
//        SSO_SIGNER_FENCE_VERSION=... node scripts/ci/sso-signer-fence.mjs
const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const ACTIONS = ['read', 'running', 'stopped'];
const KEY = /^[A-Za-z0-9_-]{43}$/u;
const TIMEOUT_MS = 60_000;
const REFUSALS = ['unauthorized', 'misconfigured', 'unavailable', 'moved'];

/** The current control key; a rotation publishes `{"current","previous"}`. */
function controlKey(raw) {
  if (KEY.test(raw ?? '')) return raw;
  let current;
  try {
    ({ current } = JSON.parse(raw));
  } catch {
    // Reported below without the value.
  }
  assert.ok(KEY.test(current ?? ''), 'SSO_SIGNER_CONTROL_KEY is malformed');
  return current;
}

function fenceOf(result) {
  // The signer answers with a code only; anything else is not repeated.
  const code = REFUSALS.includes(result?.error)
    ? result.error
    : 'unexpected reply';
  assert.equal(result?.ok, true, `The signer refused: ${code}`);
  const { mode, version } = result.fence ?? {};
  assert.ok(
    ['running', 'stopped'].includes(mode) && Number.isSafeInteger(version),
    'The signer refused: unexpected reply'
  );
  return { mode, version };
}

/**
 * Performs one action through `control` and returns the fence read back
 * afterwards. A set is sent once; a failed one is not retried, because its
 * outcome is only known from the next read. `running` names the version it was
 * planned on; the signer refuses it with `moved` after any later write.
 */
export async function operateFence(control, env) {
  const action = env.SSO_SIGNER_FENCE_ACTION;
  const reason = env.SSO_SIGNER_FENCE_REASON ?? '';
  assert.ok(ACTIONS.includes(action), 'Unknown fence action');
  const key = controlKey(env.SSO_SIGNER_CONTROL_KEY);
  if (action === 'read') return fenceOf(await control.readFence(key));
  assert.match(reason, /^(?=.*\S)[\x20-\x7e]{1,200}$/u, 'Give a plain reason');
  const planned = [];
  if (action === 'running') {
    const version = env.SSO_SIGNER_FENCE_VERSION ?? '';
    assert.match(
      version,
      /^(?:0|[1-9]\d{0,14})$/u,
      'Give the fence version that the last read or stop printed'
    );
    planned.push(Number(version));
  }
  const set = fenceOf(await control.setFence(key, action, reason, ...planned));
  const read = fenceOf(await control.readFence(key));
  assert.deepEqual(
    read,
    { mode: action, version: set.version },
    'The fence moved again'
  );
  return read;
}

/** A local proxy whose one binding reaches the deployed signer. */
async function connect() {
  const { getPlatformProxy } = await import('wrangler');
  const directory = mkdtempSync(join(tmpdir(), 'sso-signer-fence-'));
  const configPath = join(directory, 'fence.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'sso-signer-fence',
      account_id: ACCOUNT,
      compatibility_date: '2026-09-28',
      services: [
        {
          binding: 'CONTROL',
          service: 'tuturuuu-sso-signer',
          entrypoint: 'ControlEntry',
          remote: true,
        },
      ],
    })
  );
  const proxy = await getPlatformProxy({
    configPath,
    envFiles: [],
    persist: false,
  });
  return {
    control: proxy.env.CONTROL,
    async close() {
      await proxy.dispose();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const timer = setTimeout(() => {
    console.error('The signer did not answer in time; read the fence again');
    process.exit(1);
  }, TIMEOUT_MS);
  let session;
  try {
    session = await connect();
    const { mode, version } = await operateFence(session.control, process.env);
    console.log(`SSO signer fence: ${mode} (version ${version})`);
  } catch (error) {
    console.error(
      error?.code === 'ERR_ASSERTION'
        ? error.message.split('\n')[0]
        : 'The signer could not be reached; read the fence again'
    );
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
    await session?.close();
  }
}
