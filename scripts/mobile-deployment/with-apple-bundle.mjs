#!/usr/bin/env node
// Runs one command with an ephemeral, step-scoped deployment bundle: Apple's by
// default, or Android's with --platform android.
// Hydrated credentials never touch GITHUB_ENV and the key and profile files are
// removed as soon as the command exits.
//
//   with-apple-bundle.mjs <name> [--mobile-root <dir>] [--platform <ios|android>] -- <cmd> [args...]

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const FETCH_SCRIPT = join(SCRIPT_DIR, 'fetch-apple-bundle.sh');

export function parseArgs(argv) {
  const sep = argv.indexOf('--');
  if (sep < 1 || sep === argv.length - 1)
    throw new Error(
      'Use: with-apple-bundle.mjs <name> [--mobile-root <dir>] [--platform <ios|android>] -- <cmd> [args...]'
    );
  const head = argv.slice(0, sep);
  const name = head[0];
  if (!/^[a-z0-9-]+$/u.test(name)) throw new Error('Invalid bundle name');
  let mobileRoot = null;
  let platform = 'ios';
  for (let i = 1; i < head.length; i += 1) {
    if (head[i] === '--mobile-root' && head[i + 1]) {
      mobileRoot = resolve(head[i + 1]);
      i += 1;
    } else if (
      head[i] === '--platform' &&
      ['android', 'ios'].includes(head[i + 1])
    ) {
      platform = head[i + 1];
      i += 1;
    } else throw new Error(`Unknown option: ${head[i]}`);
  }
  return {
    name,
    mobileRoot,
    platform,
    command: argv[sep + 1],
    args: argv.slice(sep + 2),
  };
}

// The Mac App Store job signs with its own App Store Connect key, passed as
// environment secrets, instead of the shared deployment-bundle key. Only these
// steps read it; every other bundle name keeps the bundle key.
const MAC_STORE_KEY_STEPS = new Set([
  'macos-preflight',
  'macos-upload',
  'macos-verify',
]);
const MAC_STORE_KEY_VARIABLES = [
  'MAC_STORE_ASC_KEY_ID',
  'MAC_STORE_ASC_ISSUER_ID',
  'MAC_STORE_ASC_PRIVATE_KEY',
];

function withoutMacStoreKey(env) {
  const clean = { ...env };
  for (const name of MAC_STORE_KEY_VARIABLES) delete clean[name];
  return clean;
}

async function macStoreKeyOverride(name, env, stepDir) {
  const privateKey = env.MAC_STORE_ASC_PRIVATE_KEY;
  if (!MAC_STORE_KEY_STEPS.has(name) || !privateKey) return {};
  const keyId = env.MAC_STORE_ASC_KEY_ID ?? '';
  const issuerId = env.MAC_STORE_ASC_ISSUER_ID ?? '';
  if (!/^[A-Z0-9]{10}$/u.test(keyId))
    throw new Error(
      'MAC_STORE_ASC_KEY_ID must contain 10 uppercase letters or digits'
    );
  if (!issuerId) throw new Error('MAC_STORE_ASC_ISSUER_ID is required');
  if (!privateKey.includes('BEGIN PRIVATE KEY'))
    throw new Error('MAC_STORE_ASC_PRIVATE_KEY must be a PEM private key');
  const keysDir = join(stepDir, 'mac-store-key', 'private_keys');
  await mkdir(keysDir, { recursive: true, mode: 0o700 });
  const keyPath = join(keysDir, `AuthKey_${keyId}.p8`);
  await writeFile(
    keyPath,
    privateKey.endsWith('\n') ? privateKey : `${privateKey}\n`,
    { mode: 0o600 }
  );
  return {
    APP_STORE_CONNECT_API_KEY_ID: keyId,
    APP_STORE_CONNECT_ISSUER_ID: issuerId,
    APP_STORE_CONNECT_PRIVATE_KEY_PATH: keyPath,
    API_PRIVATE_KEYS_DIR: keysDir,
  };
}

export async function runWithAppleBundle(
  argv,
  { env = process.env, spawn = spawnSync, fetchScript = FETCH_SCRIPT } = {}
) {
  const { name, mobileRoot, platform, command, args } = parseArgs(argv);
  if (!env.RUNNER_TEMP) throw new Error('RUNNER_TEMP is required');
  const stepDir = join(
    resolve(env.RUNNER_TEMP),
    `apple-bundle-${name}-${randomUUID()}`
  );
  const envJson = join(stepDir, 'env.json');
  const targetMobileRoot = mobileRoot ?? join(stepDir, 'mobile');
  await mkdir(targetMobileRoot, { recursive: true, mode: 0o700 });
  try {
    const override = await macStoreKeyOverride(name, env, stepDir);
    const fetchEnv = { ...withoutMacStoreKey(env), RUNNER_TEMP: stepDir };
    delete fetchEnv.GITHUB_ENV;
    const fetched = spawn(
      'bash',
      [
        fetchScript,
        name,
        '--env-json',
        envJson,
        '--mobile-root',
        targetMobileRoot,
        ...(platform === 'ios' ? [] : ['--platform', platform]),
      ],
      { env: fetchEnv, stdio: 'inherit' }
    );
    if (fetched.error) throw fetched.error;
    if (fetched.status !== 0) return fetched.status ?? 1;

    const hydrated = JSON.parse(await readFile(envJson, 'utf8'));
    await rm(envJson, { force: true });

    const childEnv = { ...withoutMacStoreKey(env), ...hydrated, ...override };
    const result = spawn(command, args, { env: childEnv, stdio: 'inherit' });
    if (result.error) throw result.error;
    return result.status ?? 1;
  } finally {
    await rm(stepDir, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    process.exitCode = await runWithAppleBundle(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
