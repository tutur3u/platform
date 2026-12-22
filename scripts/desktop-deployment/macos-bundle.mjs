import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const APPS = ['Tuturuuu', 'Lumen'];
const unsignedBundle = (name) => `${name}-macos-unsigned.tar`;
export const UNSIGNED_BUNDLE = unsignedBundle('Tuturuuu');

async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// An Actions artifact drops file modes and symlinks, which a framework bundle
// needs, so the app travels as one tar.
export async function packMacosBundle(app, directory, run = execFileSync) {
  const name = basename(app, '.app');
  if (basename(app) !== `${name}.app` || !APPS.includes(name))
    throw new Error('Unexpected macOS app bundle');
  await mkdir(directory, { recursive: true });
  const archive = join(directory, unsignedBundle(name));
  run('tar', ['-cf', archive, '-C', dirname(app), basename(app)], {
    stdio: 'inherit',
    // Without this, macOS tar adds AppleDouble files that break signing.
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  return fileDigest(archive);
}

/** Unpacks exactly the archive the build job reported, into a new folder. */
export async function unpackMacosBundle(
  directory,
  destination,
  sha256,
  run = execFileSync,
  name = 'Tuturuuu'
) {
  const bundle = unsignedBundle(name);
  const app = `${name}.app`;
  if (!/^[a-f0-9]{64}$/u.test(sha256 ?? ''))
    throw new Error('The build job did not report an app digest');
  const files = await readdir(directory);
  if (files.length !== 1 || files[0] !== bundle)
    throw new Error('Expected only the unsigned macOS app');
  const archive = join(directory, bundle);
  if ((await fileDigest(archive)) !== sha256)
    throw new Error('Unsigned macOS app differs from the build job');
  await mkdir(destination);
  run('tar', ['-xf', archive, '-C', destination], { stdio: 'inherit' });
  const unpacked = await readdir(destination);
  if (unpacked.length !== 1 || unpacked[0] !== app)
    throw new Error('Unexpected content in the unsigned macOS app');
  return join(destination, app);
}
