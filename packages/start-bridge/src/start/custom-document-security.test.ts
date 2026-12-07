import { describe, expect, it, vi } from 'vitest';
import { requestNonce } from '../core/csp';

vi.mock('@tuturuuu/start-bridge/start/server-entry', () => ({
  createBridgeStartHandler: () => ({
    fetch: async () =>
      new Response(`<script nonce="${requestNonce()}"></script>`, {
        headers: { 'Content-Type': 'text/html' },
      }),
  }),
}));
vi.mock('../../../../apps/apps/src/native/api.server', () => ({
  apiRequest: () => Response.json({ ok: true }),
}));

import appsWorker from '../../../../apps/apps/cloudflare/worker';
import lmsWorker from '../../../../apps/lms/cloudflare/worker';

const allowedLmsOrigins = [
  'https://tuturuuu.com',
  'https://learn.tuturuuu.com',
  'https://teach.tuturuuu.com',
];

const env = {
  ASSETS: { fetch: async () => new Response('asset') },
  APPS_CANONICAL_HOST_ENABLED: '1',
};

describe.each(['report', 'enforce'])('custom renderers %s', (mode) => {
  it.each(['https://apps.tuturuuu.com/', 'https://tuturuuu.com/apps/'])(
    'secures Apps at %s',
    async (url) => {
      const response = await appsWorker.fetch(new Request(url), {
        ...env,
        TTR_TRUSTED_TYPES_APPS: mode,
      });
      const csp = response.headers.get('Content-Security-Policy') ?? '';
      expect(csp).toContain("'strict-dynamic'");
      expect(csp.includes('require-trusted-types-for')).toBe(
        mode === 'enforce'
      );
      const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
      expect(nonce).toBeTruthy();
      expect(await response.text()).toContain(`nonce="${nonce}"`);
      const target = response.headers.get(
        mode === 'enforce'
          ? 'Content-Security-Policy'
          : 'Content-Security-Policy-Report-Only'
      );
      expect(target).toContain('trusted-types default dompurify');
      expect(target).toContain(
        `report-uri ${new URL(url).hostname === 'tuturuuu.com' ? '/apps' : ''}/api/csp-report`
      );
    }
  );

  it.each([
    ['https://tuturuuu.com/lms', 'https://tuturuuu.com/products/lms'],
    ['https://tuturuuu.com/lms/', 'https://tuturuuu.com/products/lms'],
    ['https://tuturuuu.com/lms/vi', 'https://tuturuuu.com/vi/products/lms'],
    [
      'https://tuturuuu.com/lms/learn/dashboard',
      'https://learn.tuturuuu.com/dashboard',
    ],
    [
      'https://tuturuuu.com/lms/teach/dashboard',
      'https://teach.tuturuuu.com/dashboard',
    ],
  ])('redirects the LMS launcher %s to %s', async (url, destination) => {
    const response = await lmsWorker.fetch(new Request(url), {
      ...env,
      TTR_TRUSTED_TYPES_LMS: mode,
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(destination);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
  });

  it.each([
    [
      'https://tuturuuu.com/lms/learn//evil.example/x',
      'https://learn.tuturuuu.com/evil.example/x',
    ],
    [
      'https://tuturuuu.com/lms/teach/%2f%2fevil.example/x',
      'https://teach.tuturuuu.com/%2f%2fevil.example/x',
    ],
    [
      'https://tuturuuu.com/lms/learn/%5Cevil.example/x',
      'https://learn.tuturuuu.com/%5Cevil.example/x',
    ],
    [
      'https://tuturuuu.com/lms/learn/..%2f..%2fevil.example',
      'https://learn.tuturuuu.com/..%2f..%2fevil.example',
    ],
  ])(
    'keeps the LMS redirect for %s on an allow-listed origin',
    async (url, destination) => {
      const response = await lmsWorker.fetch(new Request(url), {
        ...env,
        TTR_TRUSTED_TYPES_LMS: mode,
      });
      expect(response.status).toBe(302);
      const location = response.headers.get('Location');
      expect(location).toBe(destination);
      const parsed = new URL(location ?? '');
      expect(allowedLmsOrigins).toContain(parsed.origin);
      expect(parsed.pathname.startsWith('//')).toBe(false);
    }
  );

  it('secures the LMS documents it still renders', async () => {
    const response = await lmsWorker.fetch(
      new Request('https://tuturuuu.com/lms/en'),
      { ...env, TTR_TRUSTED_TYPES_LMS: mode }
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    const csp = response.headers.get('Content-Security-Policy') ?? '';
    expect(csp.includes('require-trusted-types-for')).toBe(mode === 'enforce');
    expect(csp).toContain("'strict-dynamic'");
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(await response.text()).toContain(`nonce="${nonce}"`);
  });

  it.each([
    'https://lms.tuturuuu.com/',
    'https://lms.tuturuuu.com/lms',
    'http://lms.tuturuuu.com/lms',
    'http://tuturuuu.com/lms',
    'https://tuturuuu.com:8443/lms',
    'https://tuturuuu.com./lms',
    'https://LMS.TUTURUUU.COM/lms',
    'https://evil.example/lms',
  ])('does not admit the origin %s', async (url) => {
    const response = await lmsWorker.fetch(new Request(url), {
      ...env,
      TTR_TRUSTED_TYPES_LMS: mode,
    });
    expect(response.status).toBe(404);
    expect(response.headers.get('Location')).toBeNull();
    expect(response.headers.get('Content-Security-Policy')).toBeNull();
  });
});
