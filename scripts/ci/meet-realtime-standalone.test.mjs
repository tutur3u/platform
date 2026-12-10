import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  realtimeVersion,
  requireFullRealtimeForward,
} from './meet-realtime-standalone.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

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

test('full Meet refuses to overwrite a newer standalone Realtime version', async () => {
  const newer = 'b'.repeat(40);
  const current = { message: `${newer} / meet-realtime / 555 / 1` };
  for (const status of ['behind', 'diverged']) {
    await assert.rejects(
      () =>
        requireFullRealtimeForward({
          current,
          source,
          token: 'fixture-token',
          fetcher(resource) {
            assert.equal(
              resource,
              `https://api.github.com/repos/tutur3u/platform/compare/${newer}...${source}?per_page=1&page=2`
            );
            return Response.json(comparisonFor(resource, status));
          },
        }),
      /would downgrade the active source/u
    );
  }
  await assert.doesNotReject(() =>
    requireFullRealtimeForward({
      current,
      source,
      token: 'fixture-token',
      fetcher: (url) => Response.json(comparisonFor(url, 'ahead')),
    })
  );
  const deploy = readWorkflow('meet-cloudflare.yaml').jobs.deploy.steps;
  const signaling = deploy.find(({ id }) => id === 'signaling').run;
  const cli = ['wrang', 'ler'].join('');
  assert.match(
    signaling,
    new RegExp(
      String.raw`else[\s\S]*meet-realtime-standalone\.mjs full-preimage\s+fi\s+unset GH_TOKEN\s+bun x --no-install ${cli} deploy`,
      'u'
    )
  );
});
