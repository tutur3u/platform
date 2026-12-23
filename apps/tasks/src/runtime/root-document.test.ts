import { TURNSTILE_WIDGET_SCRIPT_URL } from '@tuturuuu/cloudflare/turnstile/client';
import { trustedTypesBootstrap } from '@tuturuuu/start-bridge/csp';
import { expect, it, vi } from 'vitest';
import { Route } from '../routes/__root';

vi.mock('./page-loader', () => ({ loadTasksLocale: vi.fn() }));
vi.mock('./router-shell', () => ({
  Document: () => null,
  TasksError: () => null,
  TasksNotFound: () => null,
}));

it('admits the script of the browser check, and no other outside script', () => {
  const head = Route.options.head as unknown as () => {
    scripts: { children: string }[];
  };
  const policies = head()
    .scripts.map(({ children }) => children)
    .filter((text) => text.includes('createScriptURL'));

  expect(policies).toEqual([
    trustedTypesBootstrap([TURNSTILE_WIDGET_SCRIPT_URL]),
  ]);
});
