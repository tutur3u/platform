import { chmodSync, constants, copyFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { pinToolchain } from './publish-paths.mjs';

export function copyTestNode(path) {
  copyFileSync(process.execPath, path, constants.COPYFILE_FICLONE);
  chmodSync(path, 0o700);
  return path;
}

export function usePrivateTestNode(root) {
  const originalNode = process.execPath;
  const directory = mkdtempSync(join(root, 'node-'));
  const node = copyTestNode(join(directory, 'node'));
  // Keep the real pin checks and child execution on the copied test runtime.
  process.execPath = pinToolchain(node, [], 'Node fixture').path;
  return () => {
    process.execPath = originalNode;
  };
}
