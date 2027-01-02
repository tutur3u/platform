import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodePublication,
  MOST_RELEASES,
  PUBLICATION_KEY,
  servePublication,
} from './publication-state.mjs';

const app = 'com.tuturuuu.desktop.nightly';
const DAY = 86_400_000;
const words = 'Câu này dài như một thay đổi thật trong trang Có gì mới. ';

/** One release a day, each with as many news as a busy day has. */
function publicationOf(count) {
  const first = Date.parse('2027-01-03T01:00:00.000Z');
  const releases = Array.from({ length: count }, (_, index) => {
    const published = new Date(first + index * DAY).toISOString();
    const build = Number(`${published.slice(2, 10).replaceAll('-', '')}01`);
    const version = `1.1.${build}`;
    const changes = Array.from({ length: 6 }, (_, one) => ({
      id: `change-${one}`,
      text: { en: words.repeat(2), vi: words.repeat(2) },
    }));
    return {
      version,
      build,
      source: 'a'.repeat(40),
      zip: { name: 'Nightly.zip', size: 183_000_000, sha256: 'b'.repeat(64) },
      published,
      news: { version, number: build, at: published, changes },
    };
  }).reverse();
  const [{ version, build, source, published }] = releases;
  return JSON.stringify({
    schema: 1,
    latest: { app, version, build, commit: source, published },
    feed: {
      currentRelease: version,
      releases: [{ updateTo: { pub_date: published } }],
    },
    history: { schema: 1, app, complete: true, blocked: [], releases },
  });
}

const statusOf = async (text, part) => {
  const bucket = {
    get: async (key) => key === PUBLICATION_KEY && { text: async () => text },
  };
  const request = new Request('https://tuturuuu.com/list.json');
  return (await servePublication(request, bucket, app, part)).status;
};

test('the history may grow to its limit, and one more ends every list', async () => {
  const full = publicationOf(MOST_RELEASES);
  assert.equal(
    decodePublication(full, app).history.releases.length,
    MOST_RELEASES
  );
  const more = publicationOf(MOST_RELEASES + 1);
  for (const part of ['latest', 'feed', 'history']) {
    assert.equal(await statusOf(full, part), 200, part);
    assert.equal(await statusOf(more, part), 503, part);
  }
  // The signing and the daily run read a history of up to 4 MB.
  assert.ok(Buffer.byteLength(full) < 4_000_000);
});
