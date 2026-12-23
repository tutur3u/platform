import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountMenu } from './account-menu';

vi.mock('@tuturuuu/ui/custom/sidebar-context', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/ui/custom/sidebar-context')
  >()),
  useSidebar: () => null,
}));

beforeEach(() => {
  vi.stubGlobal('location', { pathname: '/', search: '?room=synthetic' });
});
afterEach(() => vi.unstubAllGlobals());

const trigger = (
  loading: boolean,
  identity: Parameters<typeof AccountMenu>[0]['identity']
) =>
  /<button[^>]*data-slot="account-trigger"[^>]*>/u.exec(
    renderToStaticMarkup(
      <AccountMenu
        compact={false}
        identity={identity}
        loading={loading}
        onLocaleChange={() => undefined}
        onLogout={() => undefined}
        onReport={() => undefined}
      />
    )
  )?.[0];

// Logout ends the central session only when the session answer names it. An
// earlier Logout would clear Colab alone, and the next page would sign the
// person in again.
it('keeps the menu closed until it is known who is signed in', () => {
  expect(trigger(true, null)).toMatch(/\sdisabled=""/u);
});

it.each([
  ['a guest', null],
  [
    'a signed-in person',
    { id: 'synthetic', name: 'Synthetic', email: 'synthetic@example.test' },
  ],
])('opens the menu for %s once the session has answered', (_, identity) => {
  const button = trigger(
    false,
    identity as Parameters<typeof AccountMenu>[0]['identity']
  );
  expect(button).toBeDefined();
  expect(button).not.toMatch(/\sdisabled/u);
});
