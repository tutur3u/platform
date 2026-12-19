// GH-446 rollback floor guard (rollback-floor-guard.mjs, Desk e E195(3),
// E218d, GH-1664) for satellites that restore a captured version id after a
// failed release: the Meet frontend and Mastermind. The pre-image's source is
// the commit its public build-info served before this run moved traffic,
// captured with `source`; `check` runs right before the restore write and
// exits non-zero on a refusal, so the restore writes nothing.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareUrl, readGitHubCompare } from './github-compare-summary.mjs';
import { assertRollbackAllowed } from './rollback-floor-guard.mjs';
import { servedBaseline, versionDetail } from './void-cf-publisher.mjs';

const SHA = /^[0-9a-f]{40}$/u;

/** Resolves when `version` of `worker`, built from `source`, may serve again. */
export function guardVoidCfRollback({
  worker,
  version,
  source,
  env = process.env,
  fetcher = fetch,
  readVersion = (id) => versionDetail(worker, id),
}) {
  return assertRollbackAllowed({
    sourceSha: source,
    versionId: version,
    isDescendant: async (base, head) => {
      const comparison = await readGitHubCompare(
        compareUrl(env.GITHUB_REPOSITORY || 'tutur3u/platform', base, head),
        { token: env.GH_TOKEN, fetcher }
      );
      return ['ahead', 'identical'].includes(comparison.status);
    },
    // cf lists a version's bindings at the top level.
    readVersion: async (id) => {
      const detail = await readVersion(id);
      return { resources: { bindings: detail?.bindings } };
    },
  });
}

/**
 * The commit a build-info endpoint serves now, or '' when it cannot be read.
 * Capture never fails a release; an unknown source only refuses a rollback.
 */
export function servedSource(url, deps = {}) {
  try {
    const sha = servedBaseline(url, {}, deps);
    // SHA.test would coerce an array such as [sha]; only a string counts.
    return typeof sha === 'string' && SHA.test(sha) ? sha : '';
  } catch {
    return '';
  }
}

function flags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2)
    out[argv[i].replace(/^--/u, '')] = argv[i + 1] ?? '';
  return out;
}

export async function main([command, ...argv], env = process.env) {
  const f = flags(argv);
  if (command === 'source') return servedSource(f.url);
  if (command === 'check') {
    await guardVoidCfRollback({
      worker: f.worker,
      version: f.version,
      source: f.source,
      env,
    });
    return `rollback floor guard allows ${f.worker} ${f.version}`;
  }
  throw new Error('usage: void-cf-rollback-guard.mjs source|check ...');
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
