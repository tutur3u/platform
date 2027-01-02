import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { posix } from 'node:path';
import { BUILD_STAMP_HEADER } from './serving-worker-stamp.mjs';
import { openWindow, requestTimeout } from './serving-workers-deadline.mjs';

// Use the browser's public route, even when build-info uses a direct origin.
export const assetBases = new Map([
  ...[
    'admin',
    'contacts',
    'learn',
    'roadmap',
    'lms',
    'teach',
    'nova',
    'tools',
    'slides',
    'sheets',
    'chat',
    'cms',
    'forms',
    'storefront',
    'git',
    'wiki',
    'external',
  ].map((app) => [app, 'https://tuturuuu.com/' + app]),
  ['ai', 'https://ai.tuturuuu.com'],
  ['docs-app', 'https://tuturuuu.com/docs'],
  ['marketing', 'https://tuturuuu.com'],
  ['rewise', 'https://rewise.tuturuuu.com'],
  ['shortener', 'https://ttr.gg'],
  ['track', 'https://track.tuturuuu.com'],
  ['workspace', 'https://workspace.tuturuuu.com'],
  ['inventory', 'https://inventory.tuturuuu.com'],
  ['pay', 'https://pay.tuturuuu.com'],
]);

const entry =
  /^_*(?:entry|index|main|client|bootstrap|start|styles?|app|router|root)(?:[._-]|$)/i;
const kind = /\.(?:m?js|css)$/i;

function spread(files, count) {
  if (files.length <= count) return files;
  if (count === 1) return files.slice(0, 1);
  return Array.from(
    { length: count },
    (_, i) => files[Math.floor((i * (files.length - 1)) / (count - 1))]
  );
}

// Keep every page dependency and named entry, then stratify the rest by
// file type so a large JS bundle cannot crowd out a small set of styles.
export function assetSample(base, paths, entries, previous = {}) {
  const urls = new Set(entries);
  const scripts = new Set();
  const styles = new Set();
  const prefix = new URL(base).pathname;
  for (const file of [...paths].sort()) {
    if (!kind.test(file) || Object.hasOwn(previous, file)) continue;
    const relative =
      prefix !== '/' && file.startsWith(prefix + '/')
        ? file.slice(prefix.length)
        : file;
    if (!relative.includes('/assets/') && !entry.test(posix.basename(relative)))
      continue;
    const parts = relative.slice(1).split('/');
    if (
      !relative.startsWith('/') ||
      parts.some(
        (part) => !part || part === '.' || part === '..' || part.includes('\\')
      )
    )
      throw new Error('Invalid sealed asset path');
    const url = base + '/' + parts.map(encodeURIComponent).join('/');
    if (urls.has(url)) continue;
    if (entry.test(posix.basename(file))) urls.add(url);
    else if (file.endsWith('.css')) styles.add(url);
    else scripts.add(url);
  }
  const nStyles = Math.min(styles.size, Math.max(8, 40 - scripts.size));
  for (const url of [
    ...spread([...styles], nStyles),
    ...spread([...scripts], 40 - nStyles),
  ])
    urls.add(url);
  if (!urls.size)
    throw new Error('No JavaScript or CSS found in sealed output');
  return [...urls];
}

// The gateway keys cached assets by URL, independent of version overrides.
// Each read needs a fresh key, including retries of a stale response.
export function assetProbeUrl(url, stamp, phase, round) {
  const probe = new URL(url);
  probe.searchParams.set(
    'release-check',
    [stamp, phase, round, randomUUID()].join('-')
  );
  return probe.href;
}

async function readAsset(url, override, stamp, fetchImpl, limits, round) {
  try {
    const response = await fetchImpl(
      assetProbeUrl(url, stamp, override ? 'staged' : 'public', round),
      {
        redirect: 'manual',
        headers: override
          ? { 'Cloudflare-Workers-Version-Overrides': override }
          : {},
        signal: AbortSignal.timeout(
          requestTimeout(limits, 15000, 'asset probe')
        ),
      }
    );
    const mime = response.headers
      .get('content-type')
      ?.split(';')[0]
      .trim()
      .toLowerCase();
    const expected = url.endsWith('.css')
      ? mime === 'text/css'
      : /^(?:text|application)\/(?:java|ecma)script$/.test(mime);
    const failure =
      response.status !== 200
        ? 'HTTP ' + response.status
        : response.headers.get(BUILD_STAMP_HEADER) !== stamp
          ? 'wrong version'
          : !expected
            ? 'wrong type'
            : null;
    if (failure) {
      await response.body?.cancel();
      return failure;
    }
    return (await response.arrayBuffer()).byteLength ? null : 'empty body';
  } catch {
    return 'read failed';
  }
}

export async function verifyAssets({
  urls,
  stamp,
  override,
  fetchImpl,
  sleep,
  now,
  stageWindow,
  record,
  summary,
}) {
  if (!urls.length) throw new Error('No sealed assets to verify');
  const phase = override ? 'staged' : 'public';
  const limits = openWindow(phase, 120000, now);
  if (stageWindow)
    limits.deadlineAt = Math.min(limits.deadlineAt, stageWindow.deadlineAt);
  const missing = new Map(urls.map((url) => [url, 'not read']));
  const retried = new Set();
  let rounds = 0;
  const remaining = () => limits.deadlineAt - limits.now();
  while (missing.size && remaining() > 0 && rounds < 40) {
    rounds++;
    const queue = missing.keys();
    async function worker() {
      while (remaining() > 0) {
        const { value: url, done } = queue.next();
        if (done) return;
        if (rounds > 1) retried.add(url);
        const failure = await readAsset(
          url,
          override,
          stamp,
          fetchImpl,
          limits,
          rounds
        );
        if (remaining() <= 0) return;
        if (failure) missing.set(url, failure);
        else missing.delete(url);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(8, missing.size) }, worker)
    );
    if (!missing.size || remaining() <= 3000 || rounds === 40) break;
    await sleep(3000);
  }
  const count = urls.length - missing.size;
  const message = `${phase} assets ${count}/${urls.length} ready after ${rounds} round(s)`;
  record('assets', {
    phase,
    count,
    total: urls.length,
    rounds,
    retried: [...retried],
    missing: Object.fromEntries(missing),
  });
  if (summary)
    appendFileSync(
      summary,
      '- ' + message + ' (' + (missing.size ? 'failed' : 'passed') + ')\n'
    );
  if (missing.size) {
    const examples = [...missing]
      .slice(0, 3)
      .map(([url, why]) => url + ' (' + why + ')');
    throw new Error(message + ': ' + examples.join(', '));
  }
}
