import { createHash } from 'node:crypto';
import path from 'node:path';
const identityOutputLimit = 65536;
export function hasAsciiControl(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

// POSIX absolute on the production macOS host. Windows CI uses drive paths
// for the owned keychain, so the same rule follows that host's path style.
export function absoluteKeychainPath(entry, platform = process.platform) {
  if (typeof entry !== 'string') return false;
  const style = platform === 'win32' ? path.win32 : path.posix;
  return style.isAbsolute(entry);
}

export function keychainSearchList(output) {
  if (
    typeof output !== 'string' ||
    Buffer.byteLength(output, 'utf8') > identityOutputLimit
  )
    throw new Error('Invalid keychain search list');
  const entries = output
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const entry = JSON.parse(line.trim());
      if (
        typeof entry !== 'string' ||
        !absoluteKeychainPath(entry) ||
        entry.length > 4096 ||
        hasAsciiControl(entry)
      )
        throw new Error('Invalid keychain search list');
      return entry;
    });
  if (entries.length > 128) throw new Error('Invalid keychain search list');
  return entries;
}

export function importedIdentity(output, requested) {
  if (
    typeof output !== 'string' ||
    Buffer.byteLength(output, 'utf8') > identityOutputLimit
  )
    throw new Error('Invalid signing identity listing');
  const fingerprints = new Set();
  let rows = 0;
  let total;
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    const summary = line.match(/^\s*(\d+) valid identities found\s*$/u);
    if (summary) {
      if (total !== undefined)
        throw new Error('Invalid signing identity listing');
      total = Number(summary[1]);
      continue;
    }
    const row = line.match(/^\s*\d+\) ([A-Fa-f0-9]{40}) "([^"]+)"\s*$/u);
    if (!row || hasAsciiControl(row[2]) || total !== undefined)
      throw new Error('Invalid signing identity listing');
    rows += 1;
    if (row[2] === requested) fingerprints.add(row[1].toUpperCase());
  }
  if (total !== rows || fingerprints.size !== 1)
    throw new Error('Unique valid signing identity required');
  return [...fingerprints][0];
}

// Use the macOS identity handle only to select the imported certificate.
// The provisioning profile must authorize its full SHA-256 digest.
export function certificateDigest(execute, identity, keychain, handle) {
  const listing = execute(
    'security',
    ['find-certificate', '-a', '-Z', '-c', identity, keychain],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
      maxBuffer: identityOutputLimit,
    }
  );
  if (
    typeof listing !== 'string' ||
    Buffer.byteLength(listing, 'utf8') > identityOutputLimit
  )
    throw new Error('Invalid certificate listing');
  const hashes = listing
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('SHA-'));
  const digest = hashes[0]?.match(/^SHA-256 hash: ([a-fA-F0-9]{64})$/u);
  const selector = hashes[1]?.match(/^SHA-1 hash: ([a-fA-F0-9]{40})$/u);
  if (hashes.length !== 2 || !digest || selector?.[1].toUpperCase() !== handle)
    throw new Error('Unique imported certificate required');
  return digest[1].toUpperCase();
}

// The ledger pins the enrolled machine independently of its display name.
export function enrolledMac(route, registry) {
  const tag = new Map([
    ['m3-pro', 'M3'],
    ['m4', 'M4'],
  ]).get(route.host);
  const ids = [
    ...registry.matchAll(
      /"IOPlatformUUID"\s*=\s*"([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})"/giu
    ),
  ];
  if (
    !tag ||
    ids.length !== 1 ||
    createHash('sha256').update(ids[0][1].toUpperCase()).digest('hex') !==
      route.hostSha256
  )
    throw new Error('Enrolled signing host required');
  return {
    keychain: '/private/var/db/appsign/signing.keychain-db',
    profile: 'Tuturuuu-' + tag,
  };
}
