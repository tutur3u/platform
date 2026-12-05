import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A throwaway git repository for inventory tests, removed after the test.
export function scratchRepository(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'tracked-source-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const write = (file, source) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  };
  git('init', '-q');
  return { root, git, write };
}

// Ignore rules for the build output a shared checkout accumulates.
export const BUILD_OUTPUT_IGNORES =
  '.open-next/\n.vinext/\n.cloudflare/\nbuild\nout\n.next/\ndist/\n';
