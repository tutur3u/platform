import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  OWNER_AGE,
  OWNER_POLICY,
  publicFeed,
  receiverEnabled,
} from './owner.ts';

function read(path: string, maximum: number, executable: boolean) {
  const file = lstatSync(path);
  if (
    !file.isFile() ||
    file.nlink !== 1 ||
    file.mode & 0o022 ||
    (executable && !(file.mode & 0o100)) ||
    !file.size ||
    file.size > maximum ||
    realpathSync(path) !== path
  )
    throw new Error('Invalid receiver material');
  return readFileSync(path);
}

export function signedAgeDigest(path: string) {
  return createHash('sha256')
    .update(read(path, 32 * 1024 * 1024, true))
    .digest('hex');
}

export function ownerMaterial(resources: string) {
  if (!receiverEnabled(OWNER_POLICY, OWNER_AGE) || !resources) return null;
  const dir = join(resources, 'updates');
  const config = read(join(dir, 'owner.json'), 2048, false);
  // Signing changes the binary. Retain these bytes' digest across independent
  // checks of the enclosing app seal and the embedded program's requirement.
  return {
    ...publicFeed(config, OWNER_POLICY),
    ageSha256: signedAgeDigest(join(dir, 'age')),
  };
}
