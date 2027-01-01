import assert from 'node:assert/strict';
import test from 'node:test';
import { previousOffer } from './previous-offer.mjs';

const app = 'com.tuturuuu.desktop.nightly';
const version = '1.1.26123102';
const file = {
  name: 'Tuturuuu-Nightly-macos-arm64.zip',
  sha256: 'a'.repeat(64),
  size: 10,
};

function offered(latest, feed, history) {
  const byPath = {
    'latest.json': latest,
    'latest/releases.json': feed,
    'history.json': history,
  };
  return async (url, options) => {
    assert.equal(options.redirect, 'error');
    const path = new URL(url).pathname.slice('/desktop/nightly/'.length);
    const value = byPath[path];
    return value ? Response.json(value) : new Response(null, { status: 404 });
  };
}

test('select the actual offered Nightly and bind the earlier ZIP by digest and size', async () => {
  const latest = { app, version, build: 26123102, files: { zip: file } };
  const updateTo = {
    version,
    sha256: file.sha256,
    size: file.size,
    url: `https://tuturuuu.com/desktop/nightly/${version}/${file.name}`,
  };
  const feed = { currentRelease: version, releases: [{ updateTo }] };
  assert.deepEqual(await previousOffer(offered(latest, feed)), {
    path: version + '/' + file.name,
    ...file,
  });
  updateTo.sha256 = 'b'.repeat(64);
  await assert.rejects(previousOffer(offered(latest, feed)), /differs/u);
  await assert.rejects(previousOffer(offered(null, feed)), /incomplete/u);
});

test('only confirmed empty history permits no earlier build', async () => {
  assert.equal(
    await previousOffer(
      offered(null, null, { app, schema: 1, complete: true, releases: [] })
    ),
    null
  );
  assert.deepEqual(await previousOffer(offered()), {
    path: '1.1.26123103/' + file.name,
    name: file.name,
    size: 182761917,
    sha256: 'e10af6f7495c4c58c0397f14a51be545599e94de57cc20bd138a88b29b557298',
  });
  for (const failed of ['latest.json', 'latest/releases.json', 'history.json'])
    await assert.rejects(
      previousOffer(
        async (url) =>
          new Response(null, { status: url.endsWith(failed) ? 503 : 404 })
      )
    );

  await assert.rejects(
    previousOffer(
      offered(null, null, {
        app,
        schema: 1,
        releases: [{ version, withdrawn: true }],
      })
    ),
    /unknown/u
  );
});

test('withdrawal can use a recorded prior ZIP without treating history as empty', async () => {
  const source = 'b'.repeat(40);
  const releases = [
    {
      version: '1.1.27010101',
      build: 27010101,
      withdrawn: true,
      source,
      zip: file,
    },
    { version, build: 26123102, source, zip: file },
  ];
  assert.deepEqual(
    await previousOffer(offered(null, null, { app, schema: 1, releases })),
    { path: version + '/' + file.name, ...file }
  );
  await assert.rejects(
    previousOffer(offered(null, null, { app, schema: 1, releases: [] })),
    /unknown/u
  );
});
