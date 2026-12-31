import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  constants,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkOwnerSwitches } from './owner-switches.mjs';
import {
  approved,
  CHUNK,
} from '../../apps/desktop/app/src/main/private-update/approval.ts';
import {
  OWNER_AGE,
  OWNER_POLICY,
  receiverEnabled,
} from '../../apps/desktop/app/src/main/private-update/owner.ts';
import {
  build,
  ID,
  NAME,
  pin,
  PRODUCT,
} from '../../apps/desktop/app/src/main/private-update/policy.ts';
import {
  codeHash,
  verify,
} from '../../apps/desktop/app/src/main/private-update/stage.ts';
import { buildNumber, engine, storeFormats } from './ci-pin.mjs';
import { encryptOwner, recipient } from './ci-transport.mjs';

const day = 86400000;
export const chunkSize = CHUNK;
const limit = 8 * chunkSize;
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function requireOwner(condition) {
  if (!condition) throw new Error('Owner update refused');
}

export function authorize(env, job) {
  checkOwnerSwitches(env);
  requireOwner(
    env.GITHUB_REPOSITORY === 'tutur3u/platform' &&
      env.GITHUB_REF === 'refs/heads/main' &&
      env.GITHUB_REF_PROTECTED === 'true' &&
      env.GITHUB_RUN_ATTEMPT === '1' &&
      env.GITHUB_WORKFLOW_REF ===
        'tutur3u/platform/.github/workflows/desktop-nightly-release.yaml@refs/heads/main' &&
      env.GITHUB_JOB === job &&
      /^[1-9]\d*$/.test(env.GITHUB_RUN_ID ?? '') &&
      /^[1-9]\d*$/.test(env.GITHUB_RUN_NUMBER ?? '') &&
      /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '')
  );
  if (job === 'canary-withdraw') {
    requireOwner(
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
        env.CANARY_WITHDRAW === 'true' &&
        env.CANARY_OWNER_WITHDRAW_ENABLED === 'true' &&
        env.CANARY_FEED_REPLACE === 'true' &&
        /^[a-f0-9]{40}$/.test(env.CANARY_EXPECTED_HEAD ?? '')
    );
    return;
  }
  requireOwner(
    ['canary-sign', 'canary-approval'].includes(job) &&
      env.CANARY_OWNER_ENABLED === 'true' &&
      env.CANARY_OWNER_RECEIVER === 'true' &&
      env.CANARY_FEED_REPLACE === 'true' &&
      /^[a-f0-9]{40}$/.test(env.CANARY_SOURCE ?? '') &&
      env.CANARY_BUILD_RESULT === 'success' &&
      (env.GITHUB_EVENT_NAME === 'schedule' ||
        (env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
          env.CANARY_DISPATCH === 'true' &&
          env.CANARY_UPDATE_TEST === 'false' &&
          env.CANARY_EXPECTED_SHA === env.GITHUB_SHA &&
          (env.CANARY_CLOCK === 'true' ||
            env.CANARY_SOURCE === env.GITHUB_SHA)))
  );
  if (job === 'canary-approval')
    requireOwner(
      env.CANARY_SIGN_RESULT === 'success' &&
        env.CANARY_ADMISSION_RESULT === 'success'
    );
}

// The sign job binds the bytes to its outputs. The approval job recomputes
// every hash from the downloaded ciphertext before opening its signing key.
export function describe(file, consume = () => {}) {
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = fstatSync(fd);
    const size = stat.size;
    requireOwner(
      stat.isFile() && stat.nlink === 1 && size > 0 && size <= limit
    );
    const digest = createHash('sha256');
    const chunks = [];
    for (let offset = 0; offset < size; offset += chunkSize) {
      const bytes = Buffer.allocUnsafe(Math.min(size - offset, chunkSize));
      for (let at = 0; at < bytes.length;) {
        const n = readSync(fd, bytes, at, bytes.length - at);
        requireOwner(n > 0);
        at += n;
      }
      digest.update(bytes);
      chunks.push(hash(bytes));
      consume(bytes, chunks.length - 1);
    }
    requireOwner(fstatSync(fd).size === size);
    return { sha256: digest.digest('hex'), size, chunks };
  } finally {
    closeSync(fd);
  }
}

export function signedApp(info, expected, number) {
  requireOwner(
    info.CFBundleIdentifier === ID &&
      info.CFBundleExecutable === PRODUCT &&
      info.TuturuuuBuild === number &&
      info.TuturuuuStoreFormats === storeFormats &&
      info.LumenDataFormat === engine.lumenFormat &&
      expected.build === number
  );
  return pin(expected, 'arm64');
}

export function snapshotArchive(input, zip, expected) {
  const fd = openSync(zip, 'wx', 0o600);
  try {
    const clear = describe(input, (bytes) => writeFileSync(fd, bytes));
    requireOwner(
      clear.sha256 === expected && describe(zip).sha256 === expected
    );
    return clear;
  } finally {
    closeSync(fd);
  }
}

export function authorizeSeal(env, policy, age) {
  authorize(env, 'canary-sign');
  requireOwner(receiverEnabled(policy, age));
}

async function seal(env) {
  authorizeSeal(env, OWNER_POLICY, OWNER_AGE);
  requireOwner(process.platform === 'darwin' && process.arch === 'arm64');
  const root = mkdtempSync(join(env.RUNNER_TEMP, 'assess-'));
  try {
    const zip = join(root, 'input.zip');
    const clear = snapshotArchive(
      join(env.RUNNER_TEMP, 'Canary.zip'),
      zip,
      env.CANARY_ZIP_SHA256
    );
    const dir = mkdtempSync(join(root, 'check-'));
    execFileSync('/usr/bin/ditto', ['-x', '-k', zip, dir], {
      timeout: 120000,
      stdio: 'ignore',
      env: { LC_ALL: 'C' },
    });
    requireOwner(readdirSync(dir).join() === NAME);
    const app = join(dir, NAME);
    // Check the compiled pins and signed receiver resources in this exact ZIP.
    const { inspect } = await import('./ci-audit.mjs');
    await inspect(app, true, env.CANARY_SIGNED_ENGINE_SHA256);
    const expected = {
      build: buildNumber(env.GITHUB_RUN_NUMBER),
      arch: 'arm64',
      cdHash: await codeHash(app, 'arm64'),
      sha256: hash(
        readFileSync(join(app, 'Contents/_CodeSignature/CodeResources'))
      ),
    };
    const checked = signedApp(
      await verify(app, expected),
      expected,
      expected.build
    );
    const key = recipient(env.CANARY_OWNER_RECIPIENT);
    const out = join(env.RUNNER_TEMP, 'owner.age');
    await encryptOwner(zip, out, key);
    const cipher = describe(out);
    requireOwner(
      cipher.size > clear.size && describe(zip).sha256 === clear.sha256
    );
    const evidence = {
      run: env.GITHUB_RUN_ID,
      source: env.CANARY_SOURCE,
      sealed: Date.now(),
      recipient: hash(key),
      archive: clear.sha256,
      size: clear.size,
      pin: checked,
      cipher,
    };
    appendFileSync(
      env.GITHUB_OUTPUT,
      'owner=' + JSON.stringify(evidence) + '\n'
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function candidate(env, cipher, now) {
  authorize(env, 'canary-approval');
  requireOwner(
    typeof env.CANARY_EVIDENCE === 'string' &&
      env.CANARY_EVIDENCE.length <= 4096
  );
  const event = JSON.parse(env.CANARY_EVIDENCE);
  const minimumBuild = build(env.CANARY_MINIMUM_BUILD);
  const expected = pin(event.pin, 'arm64');
  requireOwner(
    event.run === env.GITHUB_RUN_ID &&
      event.source === env.CANARY_SOURCE &&
      event.recipient === hash(recipient(env.CANARY_OWNER_RECIPIENT)) &&
      expected.build === buildNumber(env.GITHUB_RUN_NUMBER) &&
      Number(minimumBuild) >= 47 &&
      Number(minimumBuild) < Number(expected.build) &&
      Number.isSafeInteger(event.sealed) &&
      event.sealed <= now &&
      event.sealed + day > now &&
      Number.isSafeInteger(event.size) &&
      event.size > 0 &&
      event.size < cipher.size &&
      typeof event.archive === 'string' &&
      /^[a-f0-9]{64}$/.test(event.archive) &&
      event.archive === env.CANARY_ZIP_SHA256 &&
      (env.CANARY_FEED_BOOTSTRAP === 'true'
        ? env.CANARY_CHECKED_HEAD === 'empty'
        : /^[a-f0-9]{40}$/.test(env.CANARY_CHECKED_HEAD ?? '')) &&
      JSON.stringify(event.cipher) === JSON.stringify(cipher)
  );
  return {
    schema: 1,
    audience: 'owner',
    channel: 'desktop-canary',
    source: event.source,
    minimumBuild,
    target: 'darwin-arm64',
    expires: event.sealed + day,
    size: event.size,
    archive: event.archive,
    pin: expected,
    cipher,
  };
}

export function approval(env, cipher, now) {
  const bytes = Buffer.from(JSON.stringify(candidate(env, cipher, now)));
  const key = createPrivateKey(env.CANARY_APPROVAL_KEY);
  requireOwner(key.asymmetricKeyType === 'ed25519');
  const signature = sign(null, bytes, key);
  approved(bytes, signature, env.CANARY_APPROVAL_PUBLIC, 'arm64', now);
  return { bytes, signature };
}

async function main(env, mode) {
  if (mode === 'seal') return seal(env);
  if (mode === 'current') {
    const { checkCurrent } = await import('./ci-snapshot.mjs');
    const { head, source } = await checkCurrent(env);
    requireOwner(
      head === 'empty'
        ? source === null
        : /^[0-9a-f]{40}$/.test(head) && /^[0-9a-f]{40}$/.test(source)
    );
    appendFileSync(
      env.GITHUB_OUTPUT,
      'head=' + head + '\nprior=' + (source ?? 'empty') + '\n'
    );
    return;
  }
  const inbox = join(env.RUNNER_TEMP, 'owner');
  const file = join(inbox, 'owner.age');
  if (mode === 'approve') {
    authorize(env, 'canary-approval');
    const { bytes, signature } = approval(env, describe(file), Date.now());
    for (const [name, data] of [
      ['offer.json', bytes],
      ['offer.sig', signature],
    ])
      writeFileSync(join(inbox, name), data, { flag: 'wx', mode: 0o600 });
    return;
  }
  requireOwner(mode === 'publish' || mode === 'withdraw');
  const withdraw = mode === 'withdraw';
  authorize(env, withdraw ? 'canary-withdraw' : 'canary-approval');
  const { publish } = await import('./ci-snapshot.mjs');
  await publish(
    env,
    withdraw
      ? undefined
      : {
          file,
          bytes: readFileSync(join(inbox, 'offer.json')),
          signature: readFileSync(join(inbox, 'offer.sig')),
        }
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.env, process.argv[2]).catch(() => {
    console.error(
      'Owner update unavailable. Reconcile the feed head before retrying.'
    );
    process.exitCode = 1;
  });
