/**
 * Stands in for the platform during the request check and judges the result.
 * Every answer has a text of its own, so a repeated one shows a cache.
 */
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

export const PORT = 8787;
/** Allows caching on purpose, so that only the app's own protection prevents it. */
const CACHEABLE = 'private, max-age=60, stale-while-revalidate=30';
const LISTS = '/api/v1/workspaces';
const REDIRECTS = {
  '/redirect': '/redirect-target',
  '/control-redirect': '/control-target',
};

export async function startStandIn({ port = PORT } = {}) {
  /** Every GET that arrived: { path, account, text }. */
  const log = [];
  let deliver;
  const report = new Promise((resolve) => {
    deliver = resolve;
  });
  const server = createServer((request, response) => {
    const { method, url: path } = request;
    if (method === 'POST' && path === '/report') {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (part) => {
        body += part;
      });
      request.on('end', () => {
        response.writeHead(204).end();
        try {
          deliver(JSON.parse(body));
        } catch {
          deliver({ problem: 'The report is unreadable' });
        }
      });
      return;
    }
    request.resume();
    const account = /^Bearer (account-[ab])$/u.exec(
      request.headers.authorization ?? ''
    )?.[1];
    const text = `answer-${randomBytes(12).toString('hex')}`;
    if (method === 'GET') log.push({ path, account: account ?? null, text });
    if (method === 'GET' && REDIRECTS[path]) {
      response.writeHead(302, { Location: REDIRECTS[path] }).end();
      return;
    }
    const known = [LISTS, '/control', ...Object.values(REDIRECTS)];
    if (method !== 'GET' || !known.includes(path)) {
      response.writeHead(404).end();
      return;
    }
    const body =
      path === LISTS
        ? JSON.stringify([
            {
              id: '00000000-0000-4000-8000-000000000001',
              name: text,
              personal: true,
              created_at: '2026-01-01T00:00:00.000Z',
            },
          ])
        : text;
    response.writeHead(200, {
      'Content-Type': path === LISTS ? 'application/json' : 'text/plain',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': CACHEABLE,
    });
    response.end(body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    log,
    report,
    port: server.address().port,
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** The texts that must not stay on the phone, and the one that shows they could. */
export function textsOf(log) {
  const at = (path) => log.filter((entry) => entry.path === path);
  const [cached, ...later] = at('/control');
  return {
    protectedTexts: [...at(LISTS), ...later].map(({ text }) => text),
    controlText: cached?.text ?? '',
  };
}

/**
 * `found` maps each text to the files that hold it, and `planted` is the file
 * that Android's search had to find. Returns what is wrong with the app, what
 * keeps this run from proving anything, and the names of the failed lines.
 */
export function judge({ platform, log, report, found, planted }) {
  const problems = [];
  const unproven = [];
  const failed = new Set();
  const expect = (list, condition, name, text) => {
    if (condition) return;
    failed.add(name);
    list.push(`${text} [${name}]`);
  };
  const at = (path) => log.filter((entry) => entry.path === path);
  const accounts = (path) =>
    at(path)
      .map(({ account }) => account)
      .join();
  if (!report || report.problem) {
    expect(problems, false, 'no-report', report?.problem ?? 'No report');
    return { problems, unproven, failed: [...failed] };
  }

  expect(
    problems,
    accounts(LISTS) === 'account-a,account-b',
    'two-accounts',
    `Both accounts must reach the server; it saw: ${accounts(LISTS) || 'none'}`
  );
  const lists = at(LISTS).map(({ text }) => text);
  expect(
    problems,
    lists.length === 2 &&
      report.lists?.length === 2 &&
      report.lists.every((name, index) => name === lists[index]),
    'own-list',
    'An account did not get its own list'
  );
  expect(
    problems,
    accounts('/redirect') === 'account-a' &&
      report.redirect === 'OfflineError' &&
      at('/redirect-target').length === 0,
    'redirect',
    'A redirect was followed, or was not refused by the app'
  );
  const control = at('/control');
  expect(
    problems,
    control.at(-1)?.account === 'account-b' &&
      control.at(-1).text === report.afterControl &&
      !report.control?.includes(report.afterControl),
    'already-cached',
    'The app used an answer that the shared cache already held'
  );
  const { protectedTexts, controlText } = textsOf(log);
  for (const text of protectedTexts)
    for (const file of found[text] ?? [])
      expect(
        problems,
        false,
        'answer-on-phone',
        `An answer stayed on the phone in ${file}`
      );

  // Every answer has its own text, so the same text twice came from a cache.
  // Without protection, no request for the second account may follow either.
  const cacheAnswered =
    control[0]?.account === 'account-a' &&
    report.control?.length === 2 &&
    report.control.every((text) => text === controlText);
  if (platform === 'android') {
    // The client behind `fetch` has no cache, not even for a request that
    // does not ask for a fresh answer.
    expect(
      problems,
      !cacheAnswered,
      'shared-cache',
      'A shared cache answered the unprotected request'
    );
    expect(
      problems,
      cacheAnswered ||
        (report.control?.length === 2 &&
          ['account-a', 'account-b'].every(
            (account, index) =>
              control[index]?.account === account &&
              control[index].text === report.control[index]
          )),
      'control-request',
      'The server did not count two unprotected requests with their own answers'
    );
    for (const file of found[controlText] ?? [])
      expect(
        problems,
        false,
        'control-on-phone',
        `The unprotected answer stayed on the phone in ${file}`
      );
    // Without this the search could have missed everything.
    expect(
      unproven,
      Boolean(planted?.file) && planted.found.includes(planted.file),
      'search',
      'The search did not find the text planted in the cache folder'
    );
  } else {
    // Without these the checks above would pass on a phone that never caches.
    expect(
      unproven,
      cacheAnswered,
      'shared-cache',
      'The unprotected request did not show the shared cache answering'
    );
    expect(
      unproven,
      (found[controlText] ?? []).length > 0,
      'search',
      'The search did not find the answer that the shared cache stored'
    );
  }
  expect(
    unproven,
    report.controlRedirect === 'answered' && at('/control-target').length === 1,
    'control-redirect',
    'The unprotected request did not follow its redirect'
  );
  return { problems, unproven, failed: [...failed] };
}
