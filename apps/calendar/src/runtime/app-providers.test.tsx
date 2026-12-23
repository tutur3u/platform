// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const pass = vi.hoisted(
  () =>
    ({ children }: { children?: ReactNode }) =>
      children ?? null
);
vi.mock('@tuturuuu/start-bridge/csp', () => ({
  requestNonce: () => 'request-nonce',
}));
vi.mock('@tuturuuu/satellite/client-providers', () => ({
  ClientProviders: pass,
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/fade-setting-initializer', () => ({
  FadeSettingInitializer: pass,
}));
vi.mock('@tuturuuu/ui/custom/production-indicator', () => ({
  ProductionIndicator: pass,
}));
vi.mock('@tuturuuu/ui/custom/staff-toolbar', () => ({ StaffToolbar: pass }));
vi.mock('@tuturuuu/ui/custom/tailwind-indicator', () => ({
  TailwindIndicator: pass,
}));
vi.mock('@tuturuuu/ui/custom/version-badge', () => ({ VersionBadge: pass }));
vi.mock('@tuturuuu/ui/pwa-status', () => ({ PwaStatus: pass }));
vi.mock('@tuturuuu/ui/sonner', () => ({ Toaster: pass }));
vi.mock('nuqs/adapters/tanstack-router', () => ({ NuqsAdapter: pass }));
vi.mock('./offline-registration', () => ({ CalendarOfflineProvider: pass }));

import { AppProviders } from './app-providers';

// The page policy refuses an inline script without the request nonce. The theme
// script then runs only after hydration, and a dark page paints light first.
it('gives the request nonce to every inline script, the theme script included', () => {
  const html = renderToString(
    <AppProviders locale="en" params={{}} showVersionBadge={false}>
      <main />
    </AppProviders>
  );
  const page = new DOMParser().parseFromString(html, 'text/html');
  const scripts = [...page.querySelectorAll('script')];
  expect(
    scripts.some((script) => script.text.includes('prefers-color-scheme'))
  ).toBe(true);
  expect(
    scripts.filter((script) => script.getAttribute('nonce') !== 'request-nonce')
  ).toEqual([]);
});
