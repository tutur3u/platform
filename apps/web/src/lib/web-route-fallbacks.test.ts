import { afterEach, expect, it, vi } from 'vitest';
import { webFallbacks } from '../../../../scripts/web-route-fallbacks';
import {
  getLegacyDocsRedirect,
  getLegacyOfficeRedirect,
} from './office-legacy-redirect';

afterEach(() => vi.unstubAllEnvs());

it.each(webFallbacks)(
  'keeps $route only as an unmounted fallback',
  ({ app, route }) => {
    const tail = route
      .replace(/\/(page|layout)\.tsx$/, '')
      .replace(/\[\w+\]/g, 'item');
    const url = new URL(`https://tuturuuu.com/team/${tail}?ref=example`);
    const redirect =
      app === 'docs-app' ? getLegacyDocsRedirect : getLegacyOfficeRedirect;
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
    expect(redirect(url, 'GET')).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', app);
    const mount = app === 'docs-app' ? 'docs' : app;
    const rest = tail.replace(/^(documents|office\/(slides|sheets))/, '');
    expect(redirect(url, 'GET')?.href).toBe(
      `https://tuturuuu.com/${mount}/team${rest}?ref=example`
    );
  }
);
