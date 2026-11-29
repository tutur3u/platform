import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSecretFromStdin } from './auth';
import type { CliConfig } from './config';
import { login } from './login-command';
import {
  buildRemoteLoginCommand,
  loginRemote,
  parseRemoteDestination,
  parseRemoteTtl,
} from './login-remote';

const REMOTE_TOKEN = `ttr_rlt_${'A'.repeat(43)}`;

function createConfig(): CliConfig {
  return {
    baseUrl: 'https://tuturuuu.com',
    session: {
      accessToken: 'ttr_app_access-token',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      refreshToken: 'ttr_app_refresh-token',
    },
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status,
  });
}

function createFakeSsh(exitCode = 0) {
  const calls: Array<{ args: string[]; command: string; options: unknown }> =
    [];
  let stdinText = '';
  const spawn = vi.fn((command: string, args: string[], options: unknown) => {
    calls.push({ args, command, options });
    const child = new EventEmitter() as EventEmitter & { stdin: PassThrough };
    child.stdin = new PassThrough();
    child.stdin.on('data', (chunk) => {
      stdinText += chunk.toString();
    });
    child.stdin.on('finish', () => {
      setImmediate(() => child.emit('close', exitCode));
    });
    return child;
  });
  return { calls, spawn, stdin: () => stdinText };
}

function captureOutput() {
  const writes: string[] = [];
  const record = (chunk: unknown) => {
    writes.push(String(chunk));
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(record);
  vi.spyOn(process.stderr, 'write').mockImplementation(record);
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      writes.push(args.map(String).join(' '));
    });
  }
  return writes;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ttr login remote destination validation', () => {
  it.each(['macbook1', 'me@devbox.local', 'm4_box', '10.0.0.5'])(
    'accepts %s',
    (value) => {
      expect(parseRemoteDestination(value).destination).toBe(value);
    }
  );

  it.each([
    '-oProxyCommand=touch /tmp/pwned',
    '-p2222',
    '--',
    'host;rm -rf ~',
    'host name',
    'host$(id)',
    '`id`',
    "host'",
    'me@-oProxyCommand=x',
    '-me@host',
    '',
    undefined,
  ])('refuses %s', (value) => {
    expect(() => parseRemoteDestination(value)).toThrow(/ssh alias/u);
  });

  it('bounds --ttl to 10-120 seconds', () => {
    expect(parseRemoteTtl({})).toBe(120);
    expect(parseRemoteTtl({ ttl: '45' })).toBe(45);
    for (const ttl of ['121', '9', 'abc', '60s', '-5']) {
      expect(() => parseRemoteTtl({ ttl })).toThrow(/--ttl/u);
    }
    expect(() => parseRemoteTtl({ ttl: true })).toThrow(/--ttl/u);
  });

  it('builds a fixed remote command and refuses option-like executables', () => {
    expect(buildRemoteLoginCommand('https://tuturuuu.com')).toBe(
      "'ttr' login --token - --base-url 'https://tuturuuu.com'"
    );
    expect(() => buildRemoteLoginCommand('https://x.com', '-oEvil')).toThrow();
    expect(() => buildRemoteLoginCommand('https://x.com', 'ttr;id')).toThrow();
    expect(() =>
      buildRemoteLoginCommand("https://x.com/'$(id)'", 'ttr')
    ).toThrow();
  });
});

describe('ttr login remote', () => {
  it('pipes the minted token only over ssh stdin', async () => {
    const writes = captureOutput();
    const ssh = createFakeSsh();
    const fetch = vi.fn(async () =>
      jsonResponse({
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
        host: 'macbook1',
        label: 'macbook1 via M4',
        token: REMOTE_TOKEN,
      })
    );

    await loginRemote(['login', 'remote', 'macbook1'], {}, createConfig(), {
      fetch: fetch as typeof globalThis.fetch,
      hostname: () => 'M4.local',
      spawn: ssh.spawn as never,
    });

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://tuturuuu.com/api/cli/auth/remote/token');
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).get('authorization')).toBe(
      'Bearer ttr_app_access-token'
    );
    expect(JSON.parse(String(init.body))).toEqual({
      host: 'macbook1',
      label: 'macbook1 via M4',
      refreshToken: 'ttr_app_refresh-token',
      ttlSeconds: 120,
    });

    expect(ssh.calls).toHaveLength(1);
    const [call] = ssh.calls;
    expect(call!.command).toBe('ssh');
    expect(call!.args).toEqual([
      '-T',
      '--',
      'macbook1',
      "'ttr' login --token - --base-url 'https://tuturuuu.com'",
    ]);
    expect(call!.options).toEqual({ stdio: ['pipe', 'inherit', 'inherit'] });
    expect(ssh.stdin()).toBe(`${REMOTE_TOKEN}\n`);

    expect(JSON.stringify(call)).not.toContain(REMOTE_TOKEN);
    expect(JSON.stringify(process.env)).not.toContain(REMOTE_TOKEN);
    expect(process.argv.join(' ')).not.toContain(REMOTE_TOKEN);
    expect(writes.join('')).not.toContain(REMOTE_TOKEN);
    expect(writes.join('')).toContain('Remote login on macbook1 complete.');
  });

  it('passes --ttl and --label through and keeps a failed ssh secret-free', async () => {
    const writes = captureOutput();
    const ssh = createFakeSsh(255);
    const fetch = vi.fn(async () =>
      jsonResponse({ label: 'Devbox via M4', token: REMOTE_TOKEN })
    );

    const failure = await loginRemote(
      ['login', 'remote', 'me@devbox'],
      { label: 'Devbox via M4', ttl: '30' },
      createConfig(),
      { fetch: fetch as typeof globalThis.fetch, spawn: ssh.spawn as never }
    ).catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/ssh exit 255/u);
    expect((failure as Error).message).not.toContain(REMOTE_TOKEN);
    expect(
      JSON.parse(
        String(
          (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body
        )
      )
    ).toMatchObject({
      host: 'devbox',
      label: 'Devbox via M4',
      ttlSeconds: 30,
    });
    expect(writes.join('')).not.toContain(REMOTE_TOKEN);
  });

  it('reports a refused mint without starting ssh', async () => {
    captureOutput();
    const ssh = createFakeSsh();
    const fetch = vi.fn(async () =>
      jsonResponse(
        {
          code: 'CLI_REMOTE_CHAINING_DENIED',
          error: 'A remotely minted session cannot start another remote login.',
        },
        403
      )
    );

    await expect(
      loginRemote(['login', 'remote', 'macbook1'], {}, createConfig(), {
        fetch: fetch as typeof globalThis.fetch,
        spawn: ssh.spawn as never,
      })
    ).rejects.toThrow(/cannot start another remote login/u);
    expect(ssh.spawn).not.toHaveBeenCalled();
  });

  it('refuses an injected destination before any request', async () => {
    const fetch = vi.fn();
    const ssh = createFakeSsh();
    await expect(
      loginRemote(
        ['login', 'remote', '-oProxyCommand=sh -c id'],
        {},
        createConfig(),
        { fetch: fetch as never, spawn: ssh.spawn as never }
      )
    ).rejects.toThrow(/ssh alias/u);
    expect(fetch).not.toHaveBeenCalled();
    expect(ssh.spawn).not.toHaveBeenCalled();
  });
});

describe('ttr login remote base URL', () => {
  it('never sends the saved session to a --base-url origin', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    await expect(
      login({ 'base-url': 'https://elsewhere.example' }, createConfig(), [
        'login',
        'remote',
        'macbook1',
      ])
    ).rejects.toThrow(/drop --base-url/u);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('ttr login --token -', () => {
  let configDir: string;
  const previousConfig = process.env.TUTURUUU_CONFIG;

  beforeEach(async () => {
    configDir = await mkdtemp(join(tmpdir(), 'ttr-login-stdin-'));
    process.env.TUTURUUU_CONFIG = join(configDir, 'config.json');
  });

  afterEach(async () => {
    if (previousConfig === undefined) delete process.env.TUTURUUU_CONFIG;
    else process.env.TUTURUUU_CONFIG = previousConfig;
    await rm(configDir, { force: true, recursive: true });
  });

  it('reads one line from stdin without writing a prompt', async () => {
    const writes = captureOutput();
    await expect(
      readSecretFromStdin(Readable.from([`${REMOTE_TOKEN}\nignored\n`]))
    ).resolves.toBe(REMOTE_TOKEN);
    await expect(readSecretFromStdin(Readable.from(['\n']))).rejects.toThrow(
      /No token/u
    );
    expect(writes).toEqual([]);
  });

  it('exchanges a stdin remote token for its own session without echoing it', async () => {
    const writes = captureOutput();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(
      Readable.from([`${REMOTE_TOKEN}\n`]) as never
    );
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        email: 'user@example.com',
        label: 'macbook1 via M4',
        session: {
          access_token: 'ttr_app_remote-access',
          expires_at: Math.floor(Date.now() / 1000) + 900,
          refresh_token: 'ttr_app_remote-refresh',
        },
        sessionCreated: true,
        sessionId: '00000000-0000-4000-8000-000000000001',
        userId: 'user-1',
        valid: true,
      })
    );

    await login(
      { 'base-url': 'https://tuturuuu.com', token: '-' },
      {
        baseUrl: 'https://tuturuuu.com',
      }
    );

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://tuturuuu.com/api/cli/auth/remote/exchange');
    expect(JSON.parse(String(init.body))).toEqual({ token: REMOTE_TOKEN });
    const saved = JSON.parse(
      await readFile(process.env.TUTURUUU_CONFIG!, 'utf8')
    ) as CliConfig;
    expect(saved.session?.accessToken).toBe('ttr_app_remote-access');
    expect(JSON.stringify(saved)).not.toContain(REMOTE_TOKEN);
    expect(writes.join('')).toContain('Session: macbook1 via M4');
    expect(writes.join('')).not.toContain(REMOTE_TOKEN);
  });

  it('refuses a remote token passed in argv without echoing it', async () => {
    const writes = captureOutput();
    const fetch = vi.spyOn(globalThis, 'fetch');
    const failure = await login(
      { token: REMOTE_TOKEN },
      {
        baseUrl: 'https://tuturuuu.com',
      }
    ).catch((error: Error) => error);

    expect((failure as Error).message).toMatch(/stdin only/u);
    expect((failure as Error).message).not.toContain(REMOTE_TOKEN);
    expect(fetch).not.toHaveBeenCalled();
    expect(writes.join('')).not.toContain(REMOTE_TOKEN);
  });

  it('reports a replayed token without echoing it', async () => {
    captureOutput();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(
      Readable.from([`${REMOTE_TOKEN}\n`]) as never
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ code: 'REMOTE_LOGIN_REPLAYED', error: 'used' }, 409)
    );

    const failure = await login(
      { token: '-' },
      {
        baseUrl: 'https://tuturuuu.com',
      }
    ).catch((error: Error) => error);
    expect((failure as Error).message).toMatch(/already used/u);
    expect((failure as Error).message).not.toContain(REMOTE_TOKEN);
  });
});
