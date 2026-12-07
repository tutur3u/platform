import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AccountHubState } from './sidebar-footer-context';
import { SatelliteUserMenuItems } from './satellite-user-menu-items';

const hub = vi.hoisted(() => ({
  state: null as Partial<AccountHubState> | null,
}));

vi.mock('./sidebar-footer-context', () => ({
  useAccountHub: () =>
    hub.state
      ? {
          state: { unreadCount: 0, notificationsOpen: false, ...hub.state },
          patch: vi.fn(),
          anchorRef: { current: null },
        }
      : null,
}));

beforeEach(() => {
  hub.state = null;
});

vi.mock('@tuturuuu/ui/dropdown-menu', () => {
  const Container = ({ children }: { children: ReactNode }) => <>{children}</>;
  return Object.fromEntries(
    [
      'DropdownMenuGroup',
      'DropdownMenuItem',
      'DropdownMenuPortal',
      'DropdownMenuSeparator',
      'DropdownMenuShortcut',
      'DropdownMenuSub',
      'DropdownMenuSubContent',
      'DropdownMenuSubTrigger',
    ].map((key) => [key, Container])
  );
});
const props: ComponentProps<typeof SatelliteUserMenuItems> = {
  t: (key) => key,
  languageItems: null,
  themeItems: null,
  accountItems: null,
  signedIn: true,
  onReport: vi.fn(),
  onLogout: vi.fn(),
};
it('renders a labelled public profile link separately from private account settings', () => {
  const html = renderToStaticMarkup(
    <SatelliteUserMenuItems
      {...props}
      publicProfile={{
        href: 'https://tuturuuu.com/u/creator',
        label: 'Public profile',
      }}
    />
  );
  expect(html).toContain('href="https://tuturuuu.com/u/creator"');
  expect(html).toContain('Public profile');
  expect(html).toContain('rel="noopener noreferrer"');
});
it('does not expose a profile link in a signed-out menu even if an adapter supplies one', () => {
  const html = renderToStaticMarkup(
    <SatelliteUserMenuItems
      {...props}
      signedIn={false}
      publicProfile={{
        href: 'https://tuturuuu.com/u/creator',
        label: 'Public profile',
      }}
    />
  );
  expect(html).not.toContain('/u/creator');
});
it('hides the Settings entry in a signed-out menu', () => {
  const html = renderToStaticMarkup(
    <SatelliteUserMenuItems
      {...props}
      signedIn={false}
      settings={{ label: 'Settings', onOpen: vi.fn() }}
    />
  );
  expect(html).not.toContain('Settings');
});
