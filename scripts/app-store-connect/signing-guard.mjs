#!/usr/bin/env node
// Bounds what Xcode cloud signing may change on the Apple developer account.
//
//   signing-guard.mjs before <state.json>  refuse to sign unless the App ID
//                                          already has every capability, then
//                                          record the account
//   signing-guard.mjs after <state.json>   fail unless the only additions are
//                                          distribution certificates and a Mac
//                                          App Store profile for this app
//
// Read-only: every request is a GET.

import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { MAC_APP_STORE_BUNDLE_ID } from '../desktop-deployment/mac-app-store-entitlements.mjs';
import { connectApple } from '../mobile-deployment/verify-store.mjs';
import { readAll } from './pages.mjs';

// Capabilities behind AppStore.entitlements. With them already on the App ID,
// the export has no capability to add.
export const REQUIRED_CAPABILITIES = [
  'APPLE_ID_AUTH',
  'ASSOCIATED_DOMAINS',
  'PUSH_NOTIFICATIONS',
];
const CERTIFICATE_TYPES = new Set([
  'DISTRIBUTION',
  'MAC_APP_DISTRIBUTION',
  'MAC_INSTALLER_DISTRIBUTION',
]);
const KINDS = [
  'certificates',
  'profiles',
  'bundleIds',
  'capabilities',
  'devices',
];

export async function readAccount(apple) {
  const bundles = await readAll(apple, '/v1/bundleIds?limit=200');
  const matches = bundles.data.filter(
    (item) => item.attributes?.identifier === MAC_APP_STORE_BUNDLE_ID
  );
  if (matches.length !== 1)
    throw new Error('Expected one App ID for the production bundle');
  const bundle = matches[0].id;
  const list = async (path, describe) =>
    (await readAll(apple, path)).data.map((item) => ({
      id: item.id,
      ...describe(item),
    }));
  return {
    bundle,
    certificates: await list('/v1/certificates?limit=200', (item) => ({
      type: item.attributes?.certificateType,
    })),
    profiles: await list('/v1/profiles?limit=200&include=bundleId', (item) => ({
      type: item.attributes?.profileType,
      bundle: item.relationships?.bundleId?.data?.id ?? null,
    })),
    bundleIds: bundles.data.map((item) => ({ id: item.id })),
    capabilities: await list(
      `/v1/bundleIds/${bundle}/bundleIdCapabilities`,
      (item) => ({ type: item.attributes?.capabilityType })
    ),
    devices: await list('/v1/devices?limit=200', () => ({})),
  };
}

export function missingCapabilities(account) {
  const present = new Set(account.capabilities.map((item) => item.type));
  return REQUIRED_CAPABILITIES.filter((type) => !present.has(type));
}

/** Lists changes cloud signing was not allowed to make. */
export function unexpectedChanges(before, after) {
  const problems = [];
  const added = {};
  for (const kind of KINDS) {
    const earlier = new Set(before[kind].map((item) => item.id));
    const later = new Set(after[kind].map((item) => item.id));
    const removed = [...earlier].filter((id) => !later.has(id)).length;
    if (removed) problems.push(`${removed} ${kind} removed`);
    added[kind] = after[kind].filter((item) => !earlier.has(item.id));
  }
  for (const item of added.certificates)
    if (!CERTIFICATE_TYPES.has(item.type))
      problems.push(`certificate of type ${item.type} added`);
  for (const item of added.profiles)
    if (item.type !== 'MAC_APP_STORE' || item.bundle !== before.bundle)
      problems.push(`profile of type ${item.type} added`);
  for (const kind of ['bundleIds', 'capabilities', 'devices'])
    if (added[kind].length)
      problems.push(`${added[kind].length} ${kind} added`);
  return {
    problems,
    certificates: added.certificates.map((item) => item.type),
    profiles: added.profiles.map((item) => item.type),
  };
}

async function main(phase, statePath) {
  if (!['before', 'after'].includes(phase) || !statePath)
    throw new Error('Use: signing-guard.mjs <before|after> <state.json>');
  const { apple } = await connectApple();
  const account = await readAccount(apple);
  if (phase === 'before') {
    const missing = missingCapabilities(account);
    if (missing.length)
      throw new Error(
        `Cloud signing refused: the App ID lacks ${missing.join(', ')}. Enable them on the App ID first.`
      );
    await writeFile(statePath, JSON.stringify(account), { mode: 0o600 });
    console.log('Apple account recorded; the App ID needs no new capability.');
    return;
  }
  const changes = unexpectedChanges(
    JSON.parse(await readFile(statePath, 'utf8')),
    account
  );
  console.log(
    `Cloud signing added certificates [${changes.certificates.join(', ')}] and profiles [${changes.profiles.join(', ')}].`
  );
  if (changes.problems.length)
    throw new Error(
      `Unexpected Apple account changes: ${changes.problems.join('; ')}`
    );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await main(...process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
