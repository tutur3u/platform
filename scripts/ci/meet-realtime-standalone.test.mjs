import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { realtimeVersion } from './meet-realtime-standalone.mjs';

const source = 'a'.repeat(40);
test('realtime provider version requires the canonical release label', () => {
  assert.deepEqual(realtimeVersion(`${source} / meet-realtime / 999 / 2`), {
    source,
    run: '999',
    attempt: '2',
  });
  assert.equal(realtimeVersion(`${source} / meet / 999 / 2`), null);
  assert.equal(
    realtimeVersion(`${source} / meet-realtime / 999 / 2 later`),
    null
  );
});

test('standalone realtime uses the same serialization and publisher as Meet', () => {
  const read = (name) =>
    readFileSync(
      new URL(`../../.github/workflows/${name}`, import.meta.url),
      'utf8'
    );
  const standalone = read('meet-realtime-cloudflare.yaml');
  const meet = read('meet-cloudflare.yaml');
  assert.match(
    standalone,
    /uses: \.\/\.github\/workflows\/meet-cloudflare.yaml/u
  );
  assert.match(standalone, /realtime_only: true/u);
  assert.match(meet, /group: meet-cloudflare-production-deploy/u);
  assert.match(meet, /mode: enforce/u);
  assert.match(meet, /scripts\/ci\/meet-realtime-release.mjs archive/u);
  assert.match(
    meet,
    /name: Deploy the verified frontend\n        if: inputs.realtime_only != true/u
  );
});
