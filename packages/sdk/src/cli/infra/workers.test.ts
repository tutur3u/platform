/// <reference types="vitest/globals" />
import { CLI_EXIT } from '../cli-contracts';
import { runInfraCommand, type RunInfraCommandDeps } from './index';
import { workersObservationUrl } from './workers-api';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const TOKEN = 'fixture-cloudflare-read';
const TAIL_ID = 'abcdef0123456789abcdef0123456789';
const ROOT = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}`;
const LOGS_PATH = '/workers/observability/telemetry/query';
const TAIL_PATH = '/workers/scripts/calendar-worker/tails';
const SOCKET_URL = 'wss://tail.deployments.workers.cloudflare.com/session';
const NOW = new Date('2026-11-29T00:00:00Z');
const ENV = {
  TTR_INFRA_CF_ACCOUNT_ID_PROD: ACCOUNT,
  TTR_INFRA_CF_ACCOUNT_ID: 'f'.repeat(32),
  TTR_INFRA_CF_RO_TOKEN_PROD: TOKEN,
  TTR_INFRA_CF_RO_TOKEN: 'fixture-unscoped-read',
  TTR_INFRA_CF_RO_TOKEN_ENV: 'prod',
};

async function command(
  action: string,
  flags: string[],
  deps: RunInfraCommandDeps
) {
  const result = { output: '', error: '', exitCode: 0 };
  await runInfraCommand(
    ['workers', action, 'calendar-worker', '--env', 'prod', ...flags],
    {
      envVars: ENV,
      now: () => NOW,
      ...deps,
      write(chunk) {
        result.output += chunk;
        deps.write?.(chunk);
      },
      writeErr(chunk) {
        result.error += chunk;
      },
      setExitCode(code) {
        result.exitCode = code;
      },
    }
  );
  return result;
}

function success(result: unknown, headers?: HeadersInit) {
  return Response.json({ success: true, result }, { headers });
}

function logResponse(...events: unknown[]) {
  return success(
    { events: { events } },
    { Authorization: 'response-auth-fixture' }
  );
}

function httpMock(respond: (request: Request) => Response | Promise<Response>) {
  return vi.fn<typeof fetch>(async (url, init) =>
    respond(new Request(url, init))
  );
}

describe('Workers observation allowlist', () => {
  it('pins the exact query and tail paths and only deletes the opened session', () => {
    expect(workersObservationUrl(ACCOUNT, 'POST', LOGS_PATH).href).toBe(
      ROOT + LOGS_PATH
    );
    expect(workersObservationUrl(ACCOUNT, 'POST', TAIL_PATH).href).toBe(
      ROOT + TAIL_PATH
    );
    expect(
      workersObservationUrl(ACCOUNT, 'DELETE', `${TAIL_PATH}/${TAIL_ID}`, {
        script: 'calendar-worker',
        id: TAIL_ID,
      }).href
    ).toBe(`${ROOT}${TAIL_PATH}/${TAIL_ID}`);
  });

  it.each([
    ['POST', '/workers/scripts/calendar-worker'],
    ['POST', '/workers/observability/telemetry/keys'],
    ['POST', LOGS_PATH + '?debug=true'],
    ['POST', LOGS_PATH + '/'],
    ['POST', TAIL_PATH.replace('workers', 'Workers')],
    ['POST', TAIL_PATH.replace('calendar-worker', '../calendar-worker')],
    ['POST', TAIL_PATH.replace('calendar-worker', '%2e%2e')],
    ['POST', TAIL_PATH.replace('calendar-worker', 'foo%2fbar')],
    ['POST', TAIL_PATH.replace('calendar-worker', 'foo\\bar')],
    ['POST', TAIL_PATH + '\n'],
    ['POST', TAIL_PATH + '#' + TAIL_ID],
    ['POST', 'https://foreign.test' + TAIL_PATH],
    ['POST', `${TAIL_PATH}/${TAIL_ID}`],
    ['DELETE', LOGS_PATH],
    ['DELETE', TAIL_PATH],
    ['DELETE', `${TAIL_PATH}/${'f'.repeat(32)}`],
    [
      'DELETE',
      `${TAIL_PATH.replace('calendar-worker', 'different-worker')}/${TAIL_ID}`,
    ],
    ['GET', LOGS_PATH],
    ['PATCH', TAIL_PATH],
  ])('rejects %s %s', (method, path) => {
    expect(() =>
      workersObservationUrl(ACCOUNT, method, path, {
        script: 'calendar-worker',
        id: TAIL_ID,
      })
    ).toThrow(/outside the Workers observation allowlist/u);
  });

  it('requires valid account and opened session segments', () => {
    expect(() =>
      workersObservationUrl('../' + ACCOUNT, 'POST', TAIL_PATH)
    ).toThrow();
    expect(() =>
      workersObservationUrl(ACCOUNT, 'DELETE', `${TAIL_PATH}/${TAIL_ID}`)
    ).toThrow();
    expect(() =>
      workersObservationUrl(ACCOUNT, 'DELETE', `${TAIL_PATH}/../`, {
        script: 'calendar-worker',
        id: '../',
      })
    ).toThrow();
  });
});

describe('workers logs', () => {
  it('queries scoped production telemetry with bounded non-persisted defaults', async () => {
    const fetch = httpMock(async (request) => {
      expect(request.url).toBe(ROOT + LOGS_PATH);
      expect(request.method).toBe('POST');
      expect(request.redirect).toBe('error');
      expect(request.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
      expect(await request.json()).toEqual({
        queryId: 'ttr-workers-logs',
        dry: true,
        view: 'events',
        limit: 50,
        timeframe: { from: NOW.getTime() - 15 * 60_000, to: NOW.getTime() },
        parameters: {
          datasets: ['cloudflare-workers'],
          filterCombination: 'and',
          filters: [
            {
              key: '$workers.scriptName',
              operation: 'eq',
              type: 'string',
              value: 'calendar-worker',
            },
          ],
        },
      });
      return logResponse({ source: 'cached', timestamp: NOW.getTime() });
    });
    const result = await command('logs', ['--json'], { fetch });
    expect(result).toEqual({
      output: `${JSON.stringify([{ source: 'cached', timestamp: NOW.getTime() }])}\n`,
      error: '',
      exitCode: 0,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends typed filters and formats a single capped result without terminal escapes', async () => {
    const fetch = httpMock(async (request) => {
      expect(await request.json()).toMatchObject({
        limit: 1,
        timeframe: { from: NOW.getTime() - 60 * 60_000 },
        parameters: {
          filters: [
            { key: '$workers.scriptName', value: 'calendar-worker' },
            { key: '$workers.outcome', value: 'exception' },
            { key: '$metadata.statusCode', type: 'number', value: 503 },
          ],
          needle: { value: 'cache miss', isRegex: false },
        },
      });
      return logResponse(
        {
          timestamp: NOW.getTime(),
          $metadata: {
            level: 'error',
            statusCode: 503,
            message: 'cache miss\nretry',
          },
          $workers: { outcome: 'exception' },
        },
        { source: 'extra result' }
      );
    });
    const result = await command(
      'logs',
      [
        '--minutes=60',
        '--limit=1',
        '--status=503',
        '--outcome=exception',
        '--search=cache miss',
      ],
      { fetch }
    );
    expect(result).toEqual({
      output:
        '2026-11-29T00:00:00.000Z  error  exception  503  cache miss retry\n',
      error: '',
      exitCode: 0,
    });
  });

  it.each([
    ['minutes', '0'],
    ['minutes', '61'],
    ['minutes', '1e1'],
    ['limit', '0'],
    ['limit', '201'],
    ['limit', '1.5'],
    ['status', '600'],
    ['outcome', 'not an outcome'],
    ['search', 'a'.repeat(257)],
  ])('rejects invalid --%s before network access (%s)', async (flag, value) => {
    const fetch = httpMock(() => logResponse());
    const result = await command('logs', [`--${flag}=${value}`], { fetch });
    expect(result).toMatchObject({ output: '', exitCode: CLI_EXIT.usage });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('redacts nested, flattened, tuple and textual headers and the stored credential', async () => {
    const credentialStore = {
      get: vi.fn(async () => ({
        family: 'infra' as const,
        env: 'prod' as const,
        profile: 'cloudflare',
        backend: 'keychain' as const,
        origin: 'https://api.cloudflare.com',
        scopes: ['cf:read'],
        secret: TOKEN,
        updatedAt: NOW.toISOString(),
      })),
    };
    const fetch = httpMock(() =>
      logResponse({
        source: {
          message: `worker debug ${TOKEN}`,
          request: {
            headers: {
              Authorization: 'request-auth-fixture',
              Cookie: 'session=fixture-value',
            },
          },
          'request.headers.X-Api-Key': 'private-header-fixture',
          nested: ['Cookie', 'cookie-tuple-fixture'],
          dump: '{"Authorization":"serialized-header-fixture"}',
        },
      })
    );
    for (const flags of [['--json'], []]) {
      const result = await command('logs', flags, {
        fetch,
        credentialStore,
        envVars: { TTR_INFRA_CF_ACCOUNT_ID: ACCOUNT },
      });
      expect(result).toMatchObject({ exitCode: 0, error: '' });
      expect(result.output).toContain('worker debug [REDACTED]');
      expect(result.output).not.toMatch(/fixture|private-header/u);
      if (flags.length) {
        expect(JSON.parse(result.output)[0].source).toMatchObject({
          request: { headers: null },
          'request.headers.X-Api-Key': null,
          nested: ['Cookie', null],
          dump: '[REDACTED]',
        });
      }
    }
    expect(credentialStore.get).toHaveBeenCalledWith({
      family: 'infra',
      env: 'prod',
      profile: 'cloudflare',
    });
  });

  it('falls back to the environment-bound legacy token', async () => {
    const fetch = httpMock((request) => {
      expect(request.headers.get('authorization')).toBe(
        'Bearer fixture-unscoped-read'
      );
      return logResponse();
    });
    await expect(
      command('logs', [], {
        envVars: { ...ENV, TTR_INFRA_CF_RO_TOKEN_PROD: undefined },
        fetch,
      })
    ).resolves.toMatchObject({
      exitCode: 0,
      output: 'No matching Worker events.\n',
    });
  });

  it('handles a missing credential and a forbidden response without disclosing provider content', async () => {
    const fetch = httpMock(() =>
      Response.json(
        { detail: TOKEN },
        {
          status: 403,
          headers: { 'Set-Cookie': 'private-response-fixture' },
        }
      )
    );
    const missing = await command('logs', ['--json'], {
      envVars: {
        TTR_INFRA_CF_ACCOUNT_ID: ACCOUNT,
        TTR_INFRA_CF_RO_TOKEN: TOKEN,
      },
      credentialStore: { get: async () => null },
      fetch,
    });
    expect(missing).toMatchObject({ output: '', exitCode: CLI_EXIT.auth });
    expect(missing.error).toContain('INFRA_CREDENTIAL_REQUIRED');
    expect(fetch).not.toHaveBeenCalled();

    const forbidden = await command('logs', ['--json'], { fetch });
    expect(forbidden).toMatchObject({ output: '', exitCode: CLI_EXIT.auth });
    expect(forbidden.error).toContain('HTTP 403');
    expect(forbidden.error).not.toMatch(/fixture/u);
  });
});

class FakeSocket extends EventTarget {
  binaryType: BinaryType = 'blob';
  close = vi.fn();
  send = vi.fn();
  message(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

function tailFixture(
  tail: { id: string; url?: string } = { id: TAIL_ID, url: SOCKET_URL },
  deleteStatus = 204
) {
  const requests: Request[] = [];
  const socket = new FakeSocket();
  const fetch = httpMock((request) => {
    requests.push(request);
    if (request.method === 'POST' && request.url === ROOT + TAIL_PATH)
      return success(tail);
    if (
      request.method === 'DELETE' &&
      request.url === `${ROOT}${TAIL_PATH}/${TAIL_ID}`
    ) {
      return deleteStatus === 200
        ? Response.json({ success: true, errors: [], messages: [] })
        : new Response(null, { status: deleteStatus });
    }
    throw new Error('Unexpected mocked request');
  });
  const openTailSocket = vi.fn(() => socket);
  return { requests, socket, fetch, openTailSocket };
}

function expectTailLifecycle(requests: Request[]) {
  expect(requests.map(({ method, url }) => [method, url])).toEqual([
    ['POST', ROOT + TAIL_PATH],
    ['DELETE', `${ROOT}${TAIL_PATH}/${TAIL_ID}`],
  ]);
  expect(
    requests.every(
      (request) =>
        request.redirect === 'error' &&
        request.headers.get('authorization') === `Bearer ${TOKEN}`
    )
  ).toBe(true);
}

describe('workers tail', () => {
  it('initializes trace-v1, emits bounded redacted NDJSON, and deletes only its session', async () => {
    const fixture = tailFixture();
    const running = command('tail', ['--json', '--max-events=2'], fixture);
    await vi.waitFor(() =>
      expect(fixture.openTailSocket).toHaveBeenCalledWith(
        SOCKET_URL,
        'trace-v1'
      )
    );

    fixture.socket.dispatchEvent(new Event('open'));
    expect(fixture.socket.send).toHaveBeenCalledWith('{"debug":false}');
    expect(fixture.socket.binaryType).toBe('arraybuffer');
    fixture.socket.message(
      JSON.stringify({
        logs: [{ message: [SOCKET_URL, `Authorization: Bearer ${TOKEN}`] }],
        event: { request: { headers: { Cookie: 'unknown-cookie-fixture' } } },
      })
    );
    fixture.socket.message(new TextEncoder().encode('{"outcome":"ok"}').buffer);
    fixture.socket.message('{"outcome":"ignored"}');
    const result = await running;
    expect(result).toMatchObject({ exitCode: 0, error: '' });
    expect(
      result.output
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    ).toEqual([
      {
        logs: [{ message: ['[REDACTED]', '[REDACTED]'] }],
        event: { request: { headers: null } },
      },
      { outcome: 'ok' },
    ]);
    expect(fixture.socket.close).toHaveBeenCalledTimes(1);
    expectTailLifecycle(fixture.requests);
    await expect(fixture.requests[0]?.json()).resolves.toEqual({ filters: [] });
    expect(fixture.requests[1]?.body).toBeNull();
  });

  it('cleans up when the deadline fires before the socket opens', async () => {
    vi.useFakeTimers();
    try {
      const fixture = tailFixture();
      const running = command('tail', ['--duration=1'], fixture);
      await vi.advanceTimersByTimeAsync(0);
      expect(fixture.openTailSocket).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      await expect(running).resolves.toMatchObject({
        exitCode: 0,
        output: 'No Worker events received.\n',
      });
      expect(fixture.socket.close).toHaveBeenCalledTimes(1);
      expectTailLifecycle(fixture.requests);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    'clean close',
    'unclean close',
    'error',
    'invalid frame',
    'writer error',
  ] as const)('cleans up on %s', async (end) => {
    const fixture = tailFixture();
    const running = command('tail', [], {
      ...fixture,
      write: (chunk) => {
        if (end === 'writer error' && chunk.includes('ok'))
          throw new Error(TOKEN);
      },
    });
    await vi.waitFor(() =>
      expect(fixture.openTailSocket).toHaveBeenCalledTimes(1)
    );
    if (end === 'invalid frame') {
      fixture.socket.message(TOKEN);
    } else if (end === 'writer error') {
      fixture.socket.message('{"outcome":"ok"}');
    } else if (end === 'error') {
      fixture.socket.dispatchEvent(new Event('error'));
    } else {
      fixture.socket.dispatchEvent(
        Object.assign(new Event('close'), { wasClean: end === 'clean close' })
      );
    }
    const result = await running;
    expect(result.exitCode).toBe(
      end === 'clean close' ? 0 : CLI_EXIT.unavailable
    );
    expect(result.error).not.toContain(TOKEN);
    expectTailLifecycle(fixture.requests);
  });

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)(
    'waits for the create response and cleans up the session on %s',
    async (name, exitCode) => {
      const fixture = tailFixture();
      const before = process.listeners(name);
      const response = Promise.withResolvers<Response>();
      const started = Promise.withResolvers<void>();
      const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
        if (init?.method === 'POST') {
          started.resolve();
          const opened = await response.promise;
          expect(init.signal?.aborted).toBe(false);
          fixture.requests.push(new Request(url, init));
          return opened;
        }
        return fixture.fetch(url, init);
      });

      const running = command('tail', [], { ...fixture, fetch });
      await started.promise;
      const handler = process
        .listeners(name)
        .find((listener) => !before.includes(listener));
      expect(handler).toBeDefined();
      handler?.(name);
      response.resolve(success({ id: TAIL_ID, url: SOCKET_URL }));
      await expect(running).resolves.toMatchObject({
        exitCode,
        output: '',
        error: '',
      });
      expectTailLifecycle(fixture.requests);
      expect(fixture.openTailSocket).not.toHaveBeenCalled();
      expect(process.listeners(name)).toEqual(before);
    }
  );

  it.each([200, 404])(
    'uses a fresh cleanup signal after client abort (HTTP %s)',
    async (status) => {
      const fixture = tailFixture({ id: TAIL_ID, url: SOCKET_URL }, status);
      const abort = new AbortController();
      const running = command('tail', ['--json'], {
        ...fixture,
        signal: abort.signal,
      });
      await vi.waitFor(() =>
        expect(fixture.openTailSocket).toHaveBeenCalledTimes(1)
      );
      abort.abort();
      await expect(running).resolves.toMatchObject({
        exitCode: 0,
        output: '',
        error: '',
      });
      expectTailLifecycle(fixture.requests);
      expect(fixture.requests[1]?.signal.aborted).toBe(false);
    }
  );

  it.each([
    undefined,
    'ws://tail.developers.workers.dev/id',
    'wss://tail.developers.workers.dev.foreign.test/id',
  ])(
    'cleans up a known session even when its socket URL is invalid (%s)',
    async (url) => {
      const fixture = tailFixture({ id: TAIL_ID, url });
      const result = await command('tail', ['--json'], fixture);
      expect(result).toMatchObject({
        exitCode: CLI_EXIT.unavailable,
        output: '',
      });
      expect(result.error).toContain('invalid tail WebSocket URL');
      expect(fixture.openTailSocket).not.toHaveBeenCalled();
      expectTailLifecycle(fixture.requests);
    }
  );

  it('reports an unconfirmed cleanup without repeating creation', async () => {
    const fixture = tailFixture({ id: TAIL_ID, url: SOCKET_URL }, 503);
    const openTailSocket = () => {
      throw new Error(TOKEN);
    };
    const result = await command('tail', ['--json'], {
      ...fixture,
      openTailSocket,
    });
    expect(result).toMatchObject({
      exitCode: CLI_EXIT.unavailable,
      output: '',
    });
    expect(result.error).toContain('INFRA_TAIL_CLEANUP_FAILED');
    expect(result.error).not.toContain(TOKEN);
    expectTailLifecycle(fixture.requests);
  });

  it('rejects a returned traversal ID and never attempts a delete', async () => {
    const fixture = tailFixture({ id: '../settings', url: SOCKET_URL });
    const result = await command('tail', ['--json'], fixture);
    expect(result.error).toContain('INFRA_INVALID_RESPONSE');
    expect(fixture.openTailSocket).not.toHaveBeenCalled();
    expect(fixture.requests.map(({ method }) => method)).toEqual(['POST']);
  });

  it.each([
    '--duration=0',
    '--duration=121',
    '--max-events=0',
    '--max-events=501',
  ])('rejects %s before opening a session', async (flag) => {
    const fixture = tailFixture();
    await expect(command('tail', [flag], fixture)).resolves.toMatchObject({
      exitCode: CLI_EXIT.usage,
    });
    expect(fixture.fetch).not.toHaveBeenCalled();
    expect(fixture.openTailSocket).not.toHaveBeenCalled();
  });

  it.each(['logs', 'tail'])(
    'rejects script traversal through the %s CLI',
    async (action) => {
      const fixture = tailFixture();
      let output = '';
      await runInfraCommand(
        ['workers', action, '../calendar-worker', '--env=prod'],
        {
          ...fixture,
          envVars: ENV,
          writeErr: (chunk) => {
            output += chunk;
          },
          setExitCode: vi.fn(),
        }
      );
      expect(output).toContain('Invalid Worker script name');
      expect(fixture.fetch).not.toHaveBeenCalled();
    }
  );
});
