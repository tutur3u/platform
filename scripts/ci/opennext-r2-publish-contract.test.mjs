// Workflow contract for serialized R2 incremental-cache population.
// Any remaining OpenNext workflow that passes --cacheChunkSize must pass
// --cacheChunkSize 1 (never the upstream default of 25 concurrent R2 writes).
// Lettin migrated to native TanStack Start + Void and no longer runs OpenNext
// R2 cache population.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import nodeTest from 'node:test';
import path from 'node:path';
import url from 'node:url';

const repository = path.resolve(
  path.dirname(url.fileURLToPath(import.meta.url)),
  '../..'
);
const read = (relative) =>
  fs.readFileSync(path.join(repository, relative), 'utf8');

nodeTest('lettin-cloudflare.yaml no longer invokes OpenNext R2 deploy', () => {
  const source = read('.github/workflows/lettin-cloudflare.yaml');
  assert.doesNotMatch(source, /\bdeploy:cloudflare\b/);
  assert.doesNotMatch(source, /cacheChunkSize/);
  assert.doesNotMatch(source, /refs\/heads\/production/);
});

nodeTest('every OpenNext cache-size override is exactly 1', () => {
  const workflows = fs
    .readdirSync(path.join(repository, '.github/workflows'))
    .filter((name) => name.endsWith('.yaml') || name.endsWith('.yml'));
  for (const name of workflows) {
    const relative = `.github/workflows/${name}`;
    for (const line of read(relative).split('\n')) {
      if (!line.includes('cacheChunkSize')) continue;
      assert.equal(
        line.split('cacheChunkSize').length - 1,
        1,
        `${relative} sets the cache chunk size more than once: ${line.trim()}`
      );
      assert.match(
        line,
        /--cacheChunkSize 1(?=\s|$)/,
        `${relative} sets a cache chunk size other than 1: ${line.trim()}`
      );
    }
  }
});
