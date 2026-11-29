import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './commands';

const config = vi.hoisted(() => vi.fn());
vi.mock('./command-config', () => ({ readCommandConfig: config }));

const slug = 'demo';
const path = '/api/v1/shortener/links';
const link = {
  id: '12345678-1234-4234-8234-123456789abc',
  slug,
  link: 'https://example.com/event',
  domain: 'example.com',
  title: null,
  protected: true,
  created_at: '2026-11-29T00:00:00+00:00',
  expires_at: null,
};

const output = () =>
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
const fetcher = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  config.mockResolvedValue({
    baseUrl: 'https://tuturuuu.com',
    session: {
      accessToken: 'ttr_app_test-fixture',
      refreshToken: 'fixture-refresh',
    },
  });
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ttr links', () => {
  it('shows scoped help without opening a session', async () => {
    const write = output();
    await runCli(['links', '--help']);
    expect(write).toHaveBeenCalledWith(expect.stringContaining('qr <slug>'));
    expect(config).not.toHaveBeenCalled();
  });

  it('lists pages using the signed-in transport and prints a JSON array', async () => {
    const write = output();
    fetcher.mockResolvedValueOnce(
      Response.json({ links: [link], nextCursor: link.id })
    );
    const second = {
      ...link,
      id: '12345678-1234-4234-8234-123456789abd',
      slug: 'demo-2',
    };
    fetcher.mockResolvedValueOnce(
      Response.json({ links: [second], nextCursor: null })
    );
    await runCli(['links', 'list', '--search', 'demo', '--json']);

    const [[firstUrl, init], [nextUrl]] = fetcher.mock.calls;
    expect(String(firstUrl)).toBe(
      'https://tuturuuu.com' + path + '?search=demo'
    );
    expect(String(nextUrl)).toContain('after=' + link.id);
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer ttr_app_test-fixture'
    );
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(write.mock.calls.at(-1)?.[0]))).toEqual([
      link,
      second,
    ]);
  });

  it('prints get and stats as JSON', async () => {
    const write = output();
    const stats = {
      slug,
      total_clicks: 0,
      first_click_at: null,
      last_click_at: null,
    };
    fetcher
      .mockResolvedValueOnce(Response.json(link))
      .mockResolvedValueOnce(Response.json(stats));
    await runCli(['links', 'get', slug, '--json']);
    await runCli(['links', 'stats', slug, '--json']);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain(path + '/' + slug);
    expect(String(fetcher.mock.calls[1]?.[0])).toContain(
      path + '/' + slug + '?view=stats'
    );
    expect(write.mock.calls.map(([data]) => JSON.parse(String(data)))).toEqual([
      link,
      stats,
    ]);
  });

  it.each([
    [
      'create',
      [slug, link.link, '--expires', '2h', '--protected'],
      'POST',
      { slug, url: link.link, expires: '2h', protected: true },
    ],
    [
      'update',
      [slug, '--url', link.link, '--protected', 'false', '--force-protected'],
      'PATCH',
      { url: link.link, protected: false, forceProtected: true },
    ],
    [
      'delete',
      [slug, '--yes', '--force-protected'],
      'DELETE',
      { yes: true, forceProtected: true },
    ],
  ] as const)(
    'sends %s as a server-side dry run and prints its structured plan',
    async (action, args, method, body) => {
      const write = output();
      const plan = {
        action,
        before: null,
        after: null,
        dryRun: true,
        wouldChange: true,
      };
      fetcher.mockResolvedValueOnce(Response.json(plan));
      await runCli(['links', action, ...args, '--dry-run', '--json']);
      expect(fetcher).toHaveBeenCalledTimes(1);
      const init = fetcher.mock.calls[0]?.[1];
      expect(init?.method).toBe(method);
      expect(JSON.parse(String(init?.body))).toEqual({ ...body, dryRun: true });
      expect(JSON.parse(String(write.mock.calls.at(-1)?.[0]))).toEqual(plan);
    }
  );

  it.each([
    ['create', 'api', link.link],
    ['create', 'NOPE', link.link],
    ['create', slug, 'javascript:alert(1)'],
    ['create', slug, 'data:text/plain,hello'],
    ['create', slug, 'file:///tmp/example'],
    ['create', slug, 'https://example.com/\r\n'],
    ['create', slug, link.link, '--expires', '0d'],
    ['update', slug, '--url', 'ftp://example.com'],
    ['update', slug, '--protected', 'maybe'],
    ['update', slug, '--title', 'Test', '--dry-run=false'],
    ['delete', slug, '--dry-run'],
    ['delete', slug, '--force-protected'],
  ])(
    'rejects invalid or unsafe arguments before loading the session',
    async (...args) => {
      await expect(runCli(['links', ...args])).rejects.toThrow();
      expect(config).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    }
  );

  it('restricts link options to their owning command and action', async () => {
    await expect(
      runCli(['tasks', 'list', '--force-protected'])
    ).rejects.toThrow('Unknown flag "--force-protected"');
    await expect(
      runCli(['links', 'get', slug, '--force-protected'])
    ).rejects.toThrow(/unknown option.*--force-protected/i);
    expect(config).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('propagates protection conflicts and forwards a real override when explicit', async () => {
    const write = output();
    fetcher.mockResolvedValueOnce(
      Response.json({ error: 'force_protected_required' }, { status: 409 })
    );
    await expect(
      runCli(['links', 'delete', slug, '--yes', '--json'])
    ).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(Response.json({ deleted: true, slug }));
    await runCli([
      'links',
      'delete',
      slug,
      '--yes',
      '--force-protected',
      '--json',
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      yes: true,
      forceProtected: true,
      dryRun: false,
    });
    expect(JSON.parse(String(write.mock.calls.at(-1)?.[0]))).toEqual({
      deleted: true,
      slug,
    });
  });

  it('generates SVG and PNG after verifying the link exists', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ttr-links-qr-'));
    const svg = join(directory, 'demo.svg');
    const png = join(directory, 'demo.png');
    try {
      fetcher.mockImplementation(async () => Response.json(link));
      await runCli(['links', 'qr', slug, '--svg', '-o', svg]);
      await runCli(['links', 'qr', slug, '--png', '-o', png]);
      expect(await readFile(svg, 'utf8')).toMatch(/<svg.*<path/s);
      expect((await readFile(png)).subarray(0, 8).toString('hex')).toBe(
        '89504e470d0a1a0a'
      );
      expect(
        fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)
      ).toEqual([path + '/' + slug, path + '/' + slug]);
      await expect(
        runCli(['links', 'qr', slug, '--svg', '--png'])
      ).rejects.toThrow('Choose');
      await expect(runCli(['links', 'qr', slug, '-o', svg])).rejects.toThrow(
        'EEXIST'
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
