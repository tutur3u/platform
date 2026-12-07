/**
 * Admission for Research's CSP and Trusted Types report sink, in front of the
 * shared collector. The sink is public and unauthenticated, so it costs as
 * little as possible: a declared and enforced size cap, a short list of
 * report media types, and a per-isolate admission window. It never touches a
 * binding, storage, queue or subrequest; the shared collector only logs one
 * fixed line per report entry. Per-isolate counters bound CPU and log volume,
 * not request count; a zone rate-limit rule is the request-count control.
 */

export const CSP_REPORT_MAX_BYTES = 8 * 1024;
export const CSP_REPORTS_PER_WINDOW = 30;
export const CSP_REPORT_WINDOW_MS = 60_000;

const REPORT_TYPES = new Set([
  'application/csp-report',
  'application/reports+json',
  'application/json',
]);

type Collect = (request: Request) => Promise<Response>;

/** Every sink answer: never cached, never indexed, never sniffed. */
const SINK_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
} as const;

function accepted(): Response {
  return new Response(null, { status: 204, headers: SINK_HEADERS });
}

function withSinkHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SINK_HEADERS))
    headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function discard(request: Request): Promise<Response> {
  await request.body?.cancel().catch(() => {});
  return accepted();
}

/** The body when it is at most `limit` bytes, else null (read stops early). */
async function readBounded(
  body: ReadableStream<Uint8Array> | null,
  limit: number
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * A Research report sink. `collect` receives only admitted reports, rebuilt
 * from at most CSP_REPORT_MAX_BYTES of body with no other request headers.
 */
export function createCspReportSink(
  collect: Collect,
  now: () => number = Date.now
): (request: Request) => Promise<Response> {
  let windowStart = Number.NEGATIVE_INFINITY;
  let admitted = 0;
  return async (request) => {
    if (request.method !== 'POST')
      return new Response(null, {
        status: 405,
        headers: { ...SINK_HEADERS, Allow: 'POST' },
      });
    const declared = request.headers.get('content-length');
    const size = declared && /^\d{1,6}$/u.test(declared) ? Number(declared) : 0;
    const type = (request.headers.get('content-type') ?? '')
      .split(';')[0]
      ?.trim()
      .toLowerCase();
    if (
      size < 1 ||
      size > CSP_REPORT_MAX_BYTES ||
      !REPORT_TYPES.has(type ?? '')
    )
      return discard(request);
    const time = now();
    if (!(time - windowStart < CSP_REPORT_WINDOW_MS)) {
      windowStart = time;
      admitted = 0;
    }
    if (admitted >= CSP_REPORTS_PER_WINDOW) return discard(request);
    admitted += 1;
    const body = await readBounded(request.body, CSP_REPORT_MAX_BYTES);
    if (!body) return accepted();
    return withSinkHeaders(
      await collect(
        new Request(request.url, {
          method: 'POST',
          headers: { 'Content-Type': type ?? 'application/json' },
          body,
        })
      )
    );
  };
}
