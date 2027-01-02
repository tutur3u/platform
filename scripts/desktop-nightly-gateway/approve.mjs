// Usage: approve.mjs nightly|stable COMMIT
// Prints what approved.mjs of that gateway has to hold after COMMIT was read: the
// checksum of the signing workflow, of the scripts it runs and of all that they
// load. It changes nothing. The gateway knows it only after a deploy.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const IMPORT = /\bfrom\s+'(\.[^']+)'|\bimport\(?\s*'(\.[^']+)'/gu;
const SCRIPT = /\bscripts\/[\w./-]+\.(?:mjs|js|sh)\b/gu;
const SUM = /^[a-f0-9]{64}$/u;
const WEEKLY = 'scripts/desktop-stable/weekly';

/**
 * Stable's run compares all of its tools itself, with the checksum in its rule. So
 * its gateway needs only that checksum, the workflow and what compares it.
 */
export const CHANNELS = {
  nightly: {
    workflow: '.github/workflows/desktop-preview-release.yaml',
    scripts: (workflow) => workflow.match(SCRIPT) ?? [],
  },
  stable: {
    workflow: '.github/workflows/desktop-stable-promotion.yaml',
    scripts: () => [`${WEEKLY}/gate.mjs`],
    rule: `${WEEKLY}/rule.json`,
  },
};

/** `read` gives a file of the commit that was read. */
export function approvalOf(channel, read) {
  const { workflow, scripts, rule } = CHANNELS[channel];
  const files = {};
  const add = (path) => {
    if (Object.hasOwn(files, path)) return;
    const text = read(path);
    files[path] = createHash('sha256').update(text).digest('hex');
    if (/\.m?js$/u.test(path))
      for (const [, still, late] of text.matchAll(IMPORT))
        add(posix.join(posix.dirname(path), still ?? late));
  };
  add(workflow);
  const named = scripts(read(workflow));
  assert.ok(named.length > 0, 'The workflow runs none of its scripts');
  for (const path of named) add(path);
  if (!rule) return { files };
  const { tools } = JSON.parse(read(rule));
  assert.match(tools ?? '', SUM, 'The rule of this commit names no tools');
  return { tools, files };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [channel, commit, ...rest] = process.argv.slice(2);
  assert.ok(Object.hasOwn(CHANNELS, channel ?? '') && !rest.length);
  assert.match(commit ?? '', /^[a-f0-9]{40}$/u, 'The whole commit');
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const read = (path) =>
    execFileSync('git', ['show', `${commit}:${path}`], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 10_000_000,
    });
  console.log(JSON.stringify(approvalOf(channel, read), null, 2));
}
