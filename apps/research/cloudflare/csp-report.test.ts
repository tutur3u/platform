import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CSP_REPORT_MAX_BYTES,
  CSP_REPORT_WINDOW_MS,
  CSP_REPORTS_PER_WINDOW,
  createCspReportSink,
} from './csp-report.ts';

const URL_ = 'https://tuturuuu.com/research/api/csp-report';
const REPORT = JSON.stringify({
  'csp-report': { 'effective-directive': 'trusted-types' },
});

function report(body: BodyInit | null, headers: Record<string, string> = {}) {
  const size =
    typeof body === 'string' ? new TextEncoder().encode(body).byteLength : 0;
  return new Request(URL_, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/csp-report',
      ...(size ? { 'Content-Length': String(size) } : {}),
      ...headers,
    },
    body,
    duplex: 'half',
  } as RequestInit);
}

function harness(start = 0) {
  let time = start;
  const seen: { body: string; headers: [string, string][] }[] = [];
  const sink = createCspReportSink(
    async (request) => {
      seen.push({
        body: await request.text(),
        headers: [...request.headers],
      });
      return new Response(null, { status: 204 });
    },
    () => time
  );
  return {
    sink,
    seen,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

test('admits a bounded report and forwards only its body and media type', async () => {
  const { sink, seen } = harness();
  const response = await sink(report(REPORT, { Cookie: 'sb=secret' }));
  assert.equal(response.status, 204);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.body, REPORT);
  assert.deepEqual(seen[0]?.headers, [
    ['content-type', 'application/csp-report'],
  ]);
});

test('size cap: a declared or actual body over the cap is never collected', async () => {
  const { sink, seen } = harness();
  // A declared length over the cap is dropped without reading the body.
  let pulls = 0;
  const declaredBig = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new Uint8Array(1024));
    },
  });
  const overDeclared = report(declaredBig, {
    'Content-Length': String(CSP_REPORT_MAX_BYTES + 1),
  });
  assert.equal((await sink(overDeclared)).status, 204);
  assert.equal(pulls <= 1, true, 'declared-over-cap body was read');

  // A finite body larger than its declared length is never collected.
  const finite = new TextEncoder().encode(
    'x'.repeat(CSP_REPORT_MAX_BYTES + 100)
  );
  const understated = report(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(finite);
        controller.close();
      },
    }),
    { 'Content-Length': '64' }
  );
  assert.equal((await sink(understated)).status, 204);

  // An endless body is cut off at the cap.
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(4096));
    },
    cancel() {
      cancelled = true;
    },
  });
  const lying = report(stream, { 'Content-Length': '64' });
  assert.equal((await sink(lying)).status, 204);
  assert.equal(cancelled, true);

  // No declared length (chunked) and unknown media types are dropped unread.
  assert.equal(
    (await sink(report(REPORT, { 'Content-Length': '' }))).status,
    204
  );
  assert.equal(
    (await sink(report(REPORT, { 'Content-Type': 'text/plain' }))).status,
    204
  );
  assert.equal(seen.length, 0);
});

test('rate limit: at most CSP_REPORTS_PER_WINDOW reports per window per isolate', async () => {
  const { sink, seen, advance } = harness();
  for (let i = 0; i < CSP_REPORTS_PER_WINDOW + 10; i += 1)
    assert.equal((await sink(report(REPORT))).status, 204);
  assert.equal(seen.length, CSP_REPORTS_PER_WINDOW);
  advance(CSP_REPORT_WINDOW_MS - 1);
  await sink(report(REPORT));
  assert.equal(seen.length, CSP_REPORTS_PER_WINDOW);
  advance(1);
  await sink(report(REPORT));
  assert.equal(seen.length, CSP_REPORTS_PER_WINDOW + 1);
});

test('refuses non-POST methods without collecting', async () => {
  const { sink, seen } = harness();
  const response = await sink(new Request(URL_));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'POST');
  assert.equal(seen.length, 0);
});

test('no billable fan-out: no subrequest, binding or storage from the sink', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error('fetch is not allowed in the report sink');
  }) as typeof fetch;
  try {
    const { sink } = harness();
    for (let i = 0; i < CSP_REPORTS_PER_WINDOW * 2; i += 1)
      await sink(report(REPORT));
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 0);
  const source = readFileSync(new URL('./csp-report.ts', import.meta.url), {
    encoding: 'utf8',
  });
  assert.doesNotMatch(source, /\bfetch\s*\(|\benv\b|caches\.|waitUntil/u);
  assert.doesNotMatch(source, /^import /mu);
});

test('the Worker routes the report path through the Research sink', () => {
  const worker = readFileSync(new URL('./worker.ts', import.meta.url), {
    encoding: 'utf8',
  });
  assert.match(
    worker,
    /const cspReport = createCspReportSink\(collectDocumentSecurityReport\);/u
  );
  assert.match(
    worker,
    /if \(path === CSP_REPORT_PATH\) return cspReport\(routed\);/u
  );
  assert.doesNotMatch(worker, /return collectDocumentSecurityReport\(/u);
});

test('every sink answer is uncached, unindexed and unsniffed', async () => {
  const { sink } = harness();
  const answers = [
    await sink(new Request(URL_, { method: 'GET' })),
    await sink(report(REPORT)),
    await sink(report('x'.repeat(CSP_REPORT_MAX_BYTES + 1))),
  ];
  for (const answer of answers) {
    assert.equal(answer.headers.get('cache-control'), 'no-store');
    assert.equal(answer.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(answer.headers.get('x-content-type-options'), 'nosniff');
  }
  assert.equal(answers[0]?.status, 405);
  assert.equal(answers[0]?.headers.get('allow'), 'POST');
});
