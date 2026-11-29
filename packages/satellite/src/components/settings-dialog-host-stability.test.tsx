// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  SettingsDialogShell,
  type SettingsNavGroup,
} from '@tuturuuu/ui/custom/settings-dialog-shell';
import { SETTINGS_DIALOG_OPEN_INTENT_EVENT } from '@tuturuuu/ui/hooks/settings-dialog-url';
import { withNuqsTestingAdapter } from 'nuqs/adapters/testing';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/report-problem-dialog', () => ({
  ReportProblemDialog: () => null,
}));
vi.mock('./account-switcher-menu', () => ({
  SatelliteAccountSwitcherMenu: () => null,
}));
vi.mock('./app-guide-overlay', () => ({ AppGuideOverlay: () => null }));
vi.mock('./language-wrapper', () => ({ LanguageWrapper: () => null }));
vi.mock('./system-language-wrapper', () => ({
  SystemLanguageWrapper: () => null,
}));
vi.mock('./theme-dropdown-items', () => ({ ThemeDropdownItems: () => null }));

import { SatelliteSettingsDialogHost } from './user-nav-client';

function TestIcon({ className }: { className?: string }) {
  return <span className={className} />;
}

const navItems: SettingsNavGroup[] = [
  {
    label: 'Account',
    items: [
      { icon: TestIcon, label: 'Profile', name: 'profile' },
      { icon: TestIcon, label: 'Security', name: 'security' },
      { icon: TestIcon, label: 'Mira', name: 'mira' },
    ],
  },
  {
    label: 'Preferences',
    items: [{ icon: TestIcon, label: 'Appearance', name: 'appearance' }],
  },
];

/** An app-owned settings dialog, the shape every satellite passes the host. */
function AppSettingsDialog({
  defaultTab = 'profile',
}: {
  defaultTab?: string;
}) {
  const [activeTab, setActiveTab] = useState(defaultTab);
  return (
    <SettingsDialogShell
      activeTab={activeTab}
      navItems={navItems}
      onActiveTabChange={setActiveTab}
      showOnboardingGuide={false}
    >
      <p>{`${activeTab} panel`}</p>
    </SettingsDialogShell>
  );
}

const user = { email: 'ada@example.com', id: 'user-1' } as never;
const overlay = () => document.querySelector('[data-slot="dialog-overlay"]');

describe('SatelliteSettingsDialogHost navigation', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1024,
    });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
    }));
  });

  afterEach(cleanup);

  it('swaps only the panel when a section is chosen', () => {
    render(
      <SatelliteSettingsDialogHost
        settingsDialog={<AppSettingsDialog />}
        user={user}
      />,
      {
        wrapper: withNuqsTestingAdapter({
          hasMemory: true,
          searchParams: '?settingsDialog=open&settingsTab=profile',
        }),
      }
    );
    const dialog = screen.getByRole('dialog');
    const scrim = overlay();
    expect(scrim).not.toBeNull();
    const removed: Node[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (node === scrim || node === dialog || node.contains(dialog))
            removed.push(node);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    for (const label of ['Security', 'Mira', 'Appearance']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(screen.getByText(`${label.toLowerCase()} panel`)).toBeTruthy();
      expect(screen.getByRole('dialog')).toBe(dialog);
      expect(overlay()).toBe(scrim);
    }

    observer.disconnect();
    expect(removed).toEqual([]);
  });

  it('starts each opening from its requested tab', async () => {
    render(
      <SatelliteSettingsDialogHost
        settingsDialog={<AppSettingsDialog />}
        user={user}
      />,
      {
        wrapper: withNuqsTestingAdapter({
          hasMemory: true,
          searchParams: '?settingsDialog=open&settingsTab=security',
        }),
      }
    );
    expect(screen.getByText('security panel')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));
    expect(screen.getByText('appearance panel')).toBeTruthy();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => {
      window.dispatchEvent(
        new CustomEvent(SETTINGS_DIALOG_OPEN_INTENT_EVENT, { cancelable: true })
      );
    });
    expect(await screen.findByText('profile panel')).toBeTruthy();
  });
});
