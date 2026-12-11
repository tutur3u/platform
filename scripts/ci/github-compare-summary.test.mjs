import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { requireForwardRelease } from './control-worker-release.mjs';
import { evaluate, githubCompare } from './gateway-no-downgrade.mjs';
import { compareUrl, readGitHubCompare } from './github-compare-summary.mjs';
import {
  comparisonFor,
  contradictions,
  refusedCompareFixtures,
} from './github-compare-test-fixtures.mjs';
import { requireTasksForward } from './tasks-release-fence.mjs';
import { supersedingSha } from './wave1-production-supersede.mjs';
import {
  assertReleaseCandidateOnMain,
  releaseCandidateRef,
} from './wave1-release-inputs.mjs';
import { assertLiveAncestor } from './web-vinext-hosted-publish.mjs';

const source = 'a'.repeat(40);
const live = 'b'.repeat(40);
const repo = 'tutur3u/platform';
const token = 'fixture-token';
const version = '11111111-1111-1111-1111-111111111111';
const malformed = 'fixture-response-sentinel';
const formatError = /HTTP 200, \d+ bytes\): invalid JSON or UTF-8/u;
const summaryError = /Invalid GitHub compare summary/u;
const lengthError = /body length mismatch/u;

const entryPoints = [
  [
    'Finance supersede',
    'behind',
    (fetcher) =>
      supersedingSha({
        env: { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token },
        sha: source,
        deployment: { versions: [{ version_id: version, percentage: 100 }] },
        readVersion: () => ({ annotations: { 'workers/message': live } }),
        fetcher,
      }),
  ],
  [
    'Gateway no downgrade',
    'behind',
    (fetcher) =>
      evaluate({
        settings: { result: { message: `gateway ${live}` } },
        target: source,
        repo,
        token,
        compare: (args) => githubCompare({ ...args, fetchImpl: fetcher }),
      }),
  ],
  [
    'release-candidate ancestry',
    'ahead',
    (fetcher) =>
      assertReleaseCandidateOnMain(
        {
          APP: 'finance',
          RELEASE_ARTIFACT: 'true',
          REQUESTED_SHA: source,
          INPUT_ENVIRONMENT: 'wave1-finance-production',
          GITHUB_REF: releaseCandidateRef(source),
          GITHUB_SHA: source,
          GITHUB_REPOSITORY: repo,
          GH_TOKEN: token,
        },
        fetcher
      ),
  ],
  [
    'Control Worker ancestry',
    'behind',
    (fetcher) =>
      requireForwardRelease({
        live,
        source,
        release: true,
        token,
        fetcher,
      }),
  ],
  [
    'Web Vinext ancestry',
    'behind',
    (fetcher) => assertLiveAncestor(live, source, { token, fetcher }),
  ],
];

for (const [name, status, invoke] of entryPoints) {
  test(`${name} admits its complete fixture summary`, async () => {
    const result = await invoke((url) =>
      Response.json(comparisonFor(url, status))
    );
    if (name === 'Gateway no downgrade') assert.equal(result.deploy, true);
    if (name === 'Finance supersede')
      assert.deepEqual(result, { live, newer: null });
  });
  for (const [description, contradict] of contradictions) {
    test(`R3 ${name} refuses ${description}`, async () => {
      let requests = 0;
      await assert.rejects(
        invoke((url) => {
          requests += 1;
          return Response.json(contradict(comparisonFor(url, status)));
        }),
        summaryError
      );
      assert.equal(requests, 1);
    });
  }
  for (const {
    name: responseName,
    response,
    error,
  } of refusedCompareFixtures) {
    test(`${name} refuses ${responseName}`, async () => {
      let requests = 0;
      await assert.rejects(
        invoke((url, options) => {
          requests += 1;
          assert.equal(new URL(url).search, '?per_page=1&page=2');
          assert.equal(options.method, 'GET');
          assert.equal(options.redirect, 'error');
          assert.equal(options.headers['Accept-Encoding'], 'identity');
          return response(comparisonFor(url, status));
        }),
        error
      );
      assert.equal(requests, 1);
    });
  }
}

const compare = compareUrl(repo, source, live);
const read = (response, url = compare) =>
  readGitHubCompare(url, { fetcher: () => response });
const summary = comparisonFor(compare, 'ahead');
const behind = comparisonFor(compare, 'behind');
const pageHeaders = { link: '<https://fixture.invalid/?page=1>; rel="prev"' };

for (const broken of [
  { status: 'ahead' },
  { status: 'ahead', ahead_by: 1 },
  comparisonFor(compare, 'ahead', { behind_by: 1 }),
  comparisonFor(compare, 'ahead', { ahead_by: 0 }),
  comparisonFor(compare, 'identical', { ahead_by: 1 }),
  comparisonFor(compare, 'behind', { behind_by: -1 }),
  comparisonFor(compare, 'diverged', { ahead_by: 0.5 }),
  comparisonFor(compare, 'diverged', { behind_by: '1' }),
  comparisonFor(compare, 'unknown'),
  { message: 'Page out of range' },
  comparisonFor(compare, 'behind', { message: 'Page out of range' }),
]) {
  test(`an empty commit page cannot fix summary ${JSON.stringify(broken)}`, async () => {
    await assert.rejects(
      read(Response.json({ ...broken, commits: [] }, { headers: pageHeaders })),
      /Invalid GitHub compare summary/u
    );
  });
}

test('a 304 without a validated cached body cannot authorize', async () => {
  await assert.rejects(read(new Response(null, { status: 304 })), /HTTP 304/u);
});

test('a Content-Range marker refuses even if the HTTP code is 200', async () => {
  await assert.rejects(
    read(
      Response.json(behind, { headers: { 'content-range': 'bytes 0-49/100' } })
    ),
    /partial response/u
  );
});

test('a malformed JSON summary cannot authorize', async () => {
  await assert.rejects(read(new Response('{"status":')), formatError);
});

for (const [description, shape, url = compare] of [
  ['wrong merge base for ahead', { merge_base_commit: { sha: live } }],
  [
    'wrong merge base for behind',
    { ...comparisonFor(compare, 'behind'), merge_base_commit: { sha: source } },
  ],
  ['impossible identical SHAs', comparisonFor(compare, 'identical')],
  ['extra commit on a past-the-end page', { commits: [{ sha: live }] }],
  ['empty commit page within the range', { ahead_by: 2, total_commits: 2 }],
  [
    'commit with the wrong terminal SHA',
    { ahead_by: 2, total_commits: 2, commits: [{ sha: 'd'.repeat(40) }] },
  ],
  [
    'non-SHA commit in the page',
    { ahead_by: 3, total_commits: 3, commits: [{ sha: 'wrong' }] },
  ],
  [
    'contradictory page-2 file payload',
    { files_count: 2, files: [{ filename: 'x.fixture' }] },
  ],
  ['same SHA reported ahead', {}, compareUrl(repo, source, source)],
]) {
  test(`R3 reader refuses ${description}`, async () => {
    await assert.rejects(
      read(Response.json({ ...summary, ...shape }), url),
      summaryError
    );
  });
}

test('R3 reader preserves complete comparison-wide totals', async () => {
  assert.deepEqual(await read(Response.json(summary)), summary);
});

test('R3 valid terminal page binds its commit to the requested head', async () => {
  const result = comparisonFor(compare, 'ahead', { ahead_by: 2 });
  assert.deepEqual(await read(Response.json(result)), result);
});

test('R3 a short declared identity body cannot authorize from a complete JSON prefix', async () => {
  const json = JSON.stringify(summary);
  await assert.rejects(
    read(
      new Response(json, {
        headers: { 'content-length': String(Buffer.byteLength(json) + 14) },
      })
    ),
    lengthError
  );
});

test('R3 an understated content length cannot authorize a complete JSON body', async () => {
  const json = JSON.stringify(summary);
  await assert.rejects(
    read(
      new Response(json, {
        headers: { 'content-length': String(Buffer.byteLength(json) - 14) },
      })
    ),
    lengthError
  );
});

test('R3 announced identity length is compared in bytes', async () => {
  const data = { ...summary, note: 'é' };
  const json = JSON.stringify(data);
  assert.deepEqual(
    await read(
      new Response(json, {
        headers: { 'content-length': String(Buffer.byteLength(json)) },
      })
    ),
    data
  );
});

test('R3 oversized stream with an understated length still hits the cap', async () => {
  const body = { ...summary, padding: 'x'.repeat(1024 * 1024) };
  await assert.rejects(
    read(
      Response.json(body, {
        headers: { 'content-length': '9' },
      })
    ),
    /response exceeded budget/u
  );
});

test('R3 decoded bytes with a compressed content length are refused', async () => {
  const json = JSON.stringify(summary);
  await assert.rejects(
    read(
      new Response(json, {
        headers: { 'content-encoding': 'gzip', 'content-length': '70' },
      })
    ),
    /unsupported content encoding/u
  );
});

test('R3 a complete JSON prefix from an aborted stream cannot authorize', async () => {
  const bytes = Buffer.from(JSON.stringify(summary));
  const body = new ReadableStream({
    pull(controller) {
      if (!this.sent) {
        this.sent = true;
        controller.enqueue(bytes);
      } else {
        controller.error(new Error(malformed));
      }
    },
  });
  await assert.rejects(read(new Response(body)), (error) => {
    assert.match(
      error.message,
      /HTTP 200, \d+ bytes\): incomplete body stream/u
    );
    assert.doesNotMatch(error.message, /fixture-res/u);
    return true;
  });
});

test('R3 malformed compare JSON is redacted at the Gateway CLI', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gateway-compare-redaction-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const preload = join(dir, 'fixture.mjs');
  const settings = join(dir, 'settings.json');
  writeFileSync(
    preload,
    `globalThis.fetch = () => new Response(${JSON.stringify(malformed)});`
  );
  writeFileSync(
    settings,
    JSON.stringify({ result: { message: `gateway ${live}` } })
  );
  const result = spawnSync(
    process.execPath,
    ['--import', preload, 'scripts/ci/gateway-no-downgrade.mjs', settings],
    {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        TARGET_SHA: source,
        GITHUB_REPOSITORY: repo,
      },
    }
  );
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /fixture-res/u);
  assert.match(result.stderr, formatError);
  assert.doesNotMatch(result.stdout, /deploy=true/u);
});

test('R3 malformed compare JSON is redacted on the Tasks publish gate', async () => {
  await assert.rejects(
    requireTasksForward({
      previousSha: live,
      sourceSha: source,
      token,
      fetcher: () => new Response(malformed),
    }),
    (error) => {
      assert.doesNotMatch(error.message, /fixture-res/u);
      assert.match(error.message, formatError);
      return true;
    }
  );
});

test('R3 malformed UTF-8 is redacted', async () => {
  await assert.rejects(
    read(new Response(Uint8Array.of(0xc3, 0x28))),
    formatError
  );
});

test('R3 a truncated files array is refused without repair', async () => {
  const response = new Response(
    JSON.stringify(summary).slice(0, -1) + ',"files":[{"filename":"x.fixture"}'
  );
  await assert.rejects(read(response), formatError);
});

const other = 'd'.repeat(40);
const intermediate = 'c'.repeat(40);
const pageFor = (status, total, commit, parents) =>
  comparisonFor(compare, status, {
    ahead_by: total,
    total_commits: total,
    commits: [{ sha: commit, parents }],
  });

for (const status of ['ahead', 'diverged'])
  for (const total of [2, 3, 5]) {
    test(`R4 ${status} total ${total} refuses a page commit whose parent is the head`, async () => {
      const commit = total === 2 ? live : intermediate;
      await assert.rejects(
        read(Response.json(pageFor(status, total, commit, [{ sha: live }]))),
        summaryError
      );
    });
    test(`R4 ${status} total ${total} admits a page commit with other parents`, async () => {
      const commit = total === 2 ? live : intermediate;
      const result = pageFor(status, total, commit, [{ sha: other }]);
      assert.deepEqual(await read(Response.json(result)), result);
    });
  }

for (const [status, url] of [
  ['ahead', compare],
  ['behind', compare],
  ['diverged', compare],
  ['identical', compareUrl(repo, live, live)],
])
  test(`R4 ${status} refuses a merge base whose parent is the head`, async () => {
    const result = comparisonFor(url, status);
    const head = new URL(url).pathname.split('...').at(-1);
    await assert.rejects(
      read(
        Response.json({
          ...result,
          merge_base_commit: {
            ...result.merge_base_commit,
            parents: [{ sha: head }],
          },
        }),
        url
      ),
      summaryError
    );
  });

test('R4 a malformed parent list is refused', async () => {
  await assert.rejects(
    read(Response.json(pageFor('ahead', 3, intermediate, { sha: other }))),
    summaryError
  );
});

for (const status of ['ahead', 'diverged']) {
  test(`R4 ${status} total 2 binds the page commit to the literal head`, async () => {
    await assert.rejects(
      read(Response.json(pageFor(status, 2, other, [{ sha: source }]))),
      summaryError
    );
  });
  for (const total of [3, 5])
    test(`R4 ${status} total ${total} refuses the head before the last page`, async () => {
      await assert.rejects(
        read(Response.json(pageFor(status, total, live, [{ sha: other }]))),
        summaryError
      );
    });
}

test('R4 symbolic main has no literal head to bind', async () => {
  const url = compareUrl(repo, source, 'main');
  const result = comparisonFor(url, 'ahead', {
    ahead_by: 3,
    commits: [{ sha: intermediate, parents: [{ sha: other }] }],
  });
  assert.deepEqual(await read(Response.json(result), url), result);
});

test('R4 Web Vinext compares the source against the live SHA', async () => {
  const urls = [];
  await assertLiveAncestor(live, source, {
    token,
    fetcher: (url) => {
      urls.push(url);
      return Response.json(comparisonFor(url, 'behind'));
    },
  });
  assert.deepEqual(urls, [compareUrl(repo, source, live)]);
  for (const fields of [
    { base_commit: { sha: live } },
    { merge_base_commit: { sha: other } },
  ])
    await assert.rejects(
      assertLiveAncestor(live, source, {
        token,
        fetcher: (url) => Response.json(comparisonFor(url, 'behind', fields)),
      }),
      summaryError
    );
});
