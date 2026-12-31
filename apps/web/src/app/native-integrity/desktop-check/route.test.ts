// @vitest-environment node
import { runInNewContext } from 'node:vm';
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { GET } from './route';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
afterEach(() => {
  vi.unstubAllEnvs();
});
const read = (lang: string) =>
  GET(
    new NextRequest(
      'https://tuturuuu.com/native-integrity/desktop-check?lang=' +
        encodeURIComponent(lang)
    )
  );
it('rejects missing configuration or unexpected input', async () => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '');
  expect((await read('en')).status).toBe(404);
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'public-widget');
  expect((await read('fr')).status).toBe(404);
});
it.each(['vi', 'en'])('isolates the %s check', async (lang) => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'public-widget');
  const response = await read(lang);
  expect(response.status).toBe(200);
  const policy = response.headers.get('Content-Security-Policy');
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toBe(
    (await read(lang)).headers.get('Content-Security-Policy')
  );
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  const html = await response.text();
  expect(html).toContain(`lang="${lang}"`);
  expect(html).not.toMatch(
    /<input|<form|postMessage|localStorage|ipcRenderer/i
  );
});

it.each([
  'https://other.example/native-integrity/desktop-check?lang=en',
  'https://tuturuuu.com/desktop-check?lang=en',
  'https://tuturuuu.com/native-integrity/desktop-check?lang=en&lang=vi',
  'https://tuturuuu.com/native-integrity/desktop-check?lang=en&purpose=request',
])('does not serve the challenge for %s', async (url) => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'public-widget');
  const response = await GET(new NextRequest(url));
  expect(response.status).toBe(404);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
});

it('keeps the first result when callbacks arrive late', async () => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'public-widget');
  const html = await (await read('en')).text();
  const script = html.match(/<script nonce="[^"]+">([\s\S]+?)<\/script>/)?.[1];
  if (!script) throw new Error('Missing inline check');
  for (const timeoutFirst of [true, false]) {
    const label = { textContent: '' };
    const widget = { hidden: false };
    const render = vi.fn();
    const timer = vi.fn();
    const page = runInNewContext(script + '\nwindow', {
      window: {},
      document: {
        querySelector: () => label,
        getElementById: () => widget,
      },
      turnstile: { render },
      setTimeout: timer,
      addEventListener: vi.fn(),
      clearTimeout: vi.fn(),
    });
    page.ready();
    const expire = timer.mock.calls[0]?.[0];
    const success = render.mock.calls[0]?.[1].callback;
    if (timeoutFirst) expire();
    success(true);
    expire();
    page.ready();
    expect(await page.desktopResult).toBe(timeoutFirst ? null : true);
    expect(Boolean(label.textContent)).toBe(timeoutFirst);
    expect(widget.hidden).toBe(true);
    expect(render).toHaveBeenCalledOnce();
  }
});

it('reports at once when the check cannot load', async () => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'public-widget');
  const html = await (await read('vi')).text();
  const script = html.match(/<script nonce="[^"]+">([\s\S]+?)<\/script>/)?.[1];
  if (!script) throw new Error('Missing inline check');
  const label = { textContent: '' };
  const listen = vi.fn();
  const page = runInNewContext(script + '\nwindow', {
    window: {},
    document: { querySelector: () => label, getElementById: () => ({}) },
    setTimeout: vi.fn(),
    clearTimeout: vi.fn(),
    addEventListener: listen,
  });
  const [name, onError, capture] = listen.mock.calls[0] ?? [];
  expect([name, capture]).toEqual(['error', true]);
  onError({ target: { tagName: 'SCRIPT' } });
  expect(await page.desktopResult).toBeNull();
  expect(label.textContent).toContain('Không thể tải');
});

it.each(['error-callback', 'expired-callback', 'timeout-callback'])(
  'ends the check without a result on %s',
  async (name) => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'public-widget');
    const html = await (await read('en')).text();
    const script = html.match(
      /<script nonce="[^"]+">([\s\S]+?)<\/script>/
    )?.[1];
    if (!script) throw new Error('Missing inline check');
    const label = { textContent: '' };
    const render = vi.fn();
    const page = runInNewContext(script + '\nwindow', {
      window: {},
      document: { querySelector: () => label, getElementById: () => ({}) },
      turnstile: { render },
      setTimeout: vi.fn(),
      clearTimeout: vi.fn(),
      addEventListener: vi.fn(),
    });
    page.ready();
    render.mock.calls[0]?.[1][name]();
    expect(await page.desktopResult).toBeNull();
    expect(label.textContent).toContain('could not load');
  }
);
