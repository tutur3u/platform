import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { SETTINGS_DIALOG_OPEN_INTENT_EVENT } from '@tuturuuu/ui/hooks/settings-dialog-url';
import { withNuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import UserNavClient from './user-nav-client';

const push = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('./account-switcher-menu', () => ({
  SatelliteAccountSwitcherMenu: () => <div>switch account</div>,
}));
vi.mock('./app-guide-overlay', () => ({ AppGuideOverlay: () => null }));
vi.mock('./language-wrapper', () => ({ LanguageWrapper: () => null }));
vi.mock('./system-language-wrapper', () => ({
  SystemLanguageWrapper: () => null,
}));
vi.mock('./theme-dropdown-items', () => ({ ThemeDropdownItems: () => null }));

/** Like a real settings dialog, it shows nothing until it is open. */
const SettingsDialog = (_props: { defaultTab?: string }) => (
  <DialogContent aria-describedby={undefined}>
    <DialogTitle>settings content</DialogTitle>
  </DialogContent>
);

// What useDeferredUser answers while the profile is on its way.
const waiting = { user: { id: 'actor' }, loading: true } as const;
const nav = (props: Partial<Parameters<typeof UserNavClient>[0]> = {}) => (
  <UserNavClient
    locale="en"
    settingsDialog={<SettingsDialog />}
    ttrUrl="https://tuturuuu.com"
    {...waiting}
    {...props}
  />
);
const show = () =>
  render(nav(), { wrapper: withNuqsTestingAdapter({ hasMemory: true }) });
const trigger = () =>
  screen.getByRole('button', { name: 'account_switcher.current_account' });
const openMenu = () => {
  // A disabled button takes no focus, while a simulated key would reach it.
  trigger().focus();
  expect(document.activeElement).toBe(trigger());
  fireEvent.keyDown(trigger(), { key: 'Enter' });
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  push.mockReset();
  vi.unstubAllGlobals();
});

it('holds the place of the name, then shows it in the same button', () => {
  const view = show();
  const button = trigger();
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(button.textContent).not.toContain('common.unnamed');
  expect(button.querySelectorAll('[data-slot="skeleton-line"]')).toHaveLength(
    2
  );

  view.rerender(
    nav({ user: { id: 'actor', display_name: 'Ada' }, loading: false })
  );
  expect(button.isConnected).toBe(true);
  expect(button.hasAttribute('aria-busy')).toBe(false);
  expect(button.textContent).toContain('Ada');
  expect(button.querySelector('[data-slot="skeleton-line"]')).toBeNull();
});

it('signs out while the name is still loading', async () => {
  show();
  openMenu();
  fireEvent.click(await screen.findByText('common.logout'));
  expect(push).toHaveBeenCalledTimes(1);
  expect(new URL(String(push.mock.calls[0]?.[0])).origin).toBe(
    'https://tuturuuu.com'
  );
});

it('offers account switching and settings while the name is still loading', async () => {
  show();
  openMenu();
  const menu = await screen.findByRole('menu');
  expect(menu.textContent).toContain('switch account');
  expect(menu.textContent).not.toContain('common.unnamed');
  expect(screen.queryByText('settings content')).toBeNull();
  fireEvent.click(screen.getByText('common.settings'));
  await screen.findByText('settings content');
});

it('keeps the open menu when the name arrives', async () => {
  const view = show();
  openMenu();
  const menu = await screen.findByRole('menu');
  view.rerender(
    nav({ user: { id: 'actor', display_name: 'Ada' }, loading: false })
  );
  expect(menu.isConnected).toBe(true);
  expect(menu.textContent).toContain('Ada');
});

it.each([
  [
    'another control',
    () =>
      window.dispatchEvent(
        new CustomEvent(SETTINGS_DIALOG_OPEN_INTENT_EVENT, {
          cancelable: true,
        })
      ),
  ],
  [
    'the shortcut',
    () => fireEvent.keyDown(window, { key: ',', metaKey: true }),
  ],
])('opens settings from %s while the name is still loading', async (_, ask) => {
  show();
  expect(screen.queryByText('settings content')).toBeNull();
  ask();
  await waitFor(() =>
    expect(screen.getByText('settings content')).toBeTruthy()
  );
});
