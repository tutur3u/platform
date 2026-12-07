import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  type OnUrlUpdateFunction,
  withNuqsTestingAdapter,
} from 'nuqs/adapters/testing';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../../dialog';
import {
  SettingsDialogShell,
  type SettingsNavGroup,
} from '../settings-dialog-shell';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function TestIcon({ className }: { className?: string }) {
  return <span className={className} data-testid="test-icon" />;
}

const navItems: SettingsNavGroup[] = [
  {
    label: 'Account',
    items: [
      {
        description: 'Manage profile',
        icon: TestIcon,
        label: 'Profile',
        name: 'profile',
      },
      {
        description: 'Security settings',
        disabled: true,
        icon: TestIcon,
        label: 'Security',
        name: 'security',
      },
    ],
  },
  {
    label: 'Preferences',
    items: [
      {
        description: 'Appearance settings',
        icon: TestIcon,
        label: 'Appearance',
        name: 'appearance',
      },
      {
        description: 'Forms settings',
        hideContentHeader: true,
        icon: TestIcon,
        label: 'Forms',
        name: 'forms',
      },
    ],
  },
];

function renderShell(
  activeGroupBreadcrumb?: ReactNode,
  options?: {
    content?: ReactNode;
    navItems?: SettingsNavGroup[];
    onUrlUpdate?: OnUrlUpdateFunction;
    searchParams?: string;
    showBreadcrumb?: boolean;
    showOnboardingGuide?: boolean;
  }
) {
  function Harness() {
    const [activeTab, setActiveTab] = useState('profile');

    return (
      <Dialog open>
        <SettingsDialogShell
          activeTab={activeTab}
          activeGroupBreadcrumb={activeGroupBreadcrumb}
          keyboardNavigation
          navItems={options?.navItems ?? navItems}
          onActiveTabChange={setActiveTab}
          showBreadcrumb={options?.showBreadcrumb}
          showOnboardingGuide={options?.showOnboardingGuide}
        >
          {options?.content}
          <input aria-label="Editable field" />
          <div data-testid="active-tab">{activeTab}</div>
        </SettingsDialogShell>
      </Dialog>
    );
  }

  return render(<Harness />, {
    wrapper: withNuqsTestingAdapter(options),
  });
}

describe('SettingsDialogShell keyboard navigation', () => {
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

  it('marks exactly one sidebar entry current when names repeat or share a prefix', () => {
    renderShell(undefined, {
      navItems: [
        ...navItems,
        {
          label: 'Workspace',
          items: [
            { icon: TestIcon, label: 'Profile', name: 'profile' },
            { icon: TestIcon, label: 'Profile links', name: 'profile-links' },
          ],
        },
      ],
    });

    const currentEntries = document.querySelectorAll(
      '[data-sidebar="menu-button"][aria-current="page"]'
    );
    expect(currentEntries).toHaveLength(1);
    expect(currentEntries[0]).toHaveTextContent('Profile');
    expect(currentEntries[0]).not.toHaveTextContent('Profile links');
  });

  it('focuses settings search with slash and modifier search shortcuts', () => {
    renderShell();

    const dialog = screen.getByRole('dialog');
    const searchInput = screen.getByPlaceholderText(
      'settings.search_settings_placeholder'
    );

    fireEvent.keyDown(dialog, { key: '/' });
    expect(searchInput).toHaveFocus();

    const editableInput = screen.getByLabelText('Editable field');
    editableInput.focus();

    fireEvent.keyDown(editableInput, { ctrlKey: true, key: 'f' });
    expect(searchInput).toHaveFocus();
  });

  it('moves between enabled settings sections with Alt navigation shortcuts', () => {
    renderShell();

    const dialog = screen.getByRole('dialog');
    const activeTab = screen.getByTestId('active-tab');

    fireEvent.keyDown(dialog, { altKey: true, key: 'ArrowDown' });
    expect(activeTab).toHaveTextContent('appearance');

    fireEvent.keyDown(dialog, { altKey: true, key: 'ArrowUp' });
    expect(activeTab).toHaveTextContent('profile');

    fireEvent.keyDown(dialog, { altKey: true, key: 'End' });
    expect(activeTab).toHaveTextContent('forms');

    fireEvent.keyDown(dialog, { altKey: true, key: 'Home' });
    expect(activeTab).toHaveTextContent('profile');
  });

  it('restores the active section from the URL and persists tab changes', async () => {
    const onUrlUpdate = vi.fn<OnUrlUpdateFunction>();

    renderShell(undefined, {
      onUrlUpdate,
      searchParams: '?settingsDialog=open&settingsTab=appearance',
    });

    await waitFor(() =>
      expect(screen.getByTestId('active-tab')).toHaveTextContent('appearance')
    );

    fireEvent.click(screen.getAllByText('Profile')[0]!);

    await waitFor(() => {
      const update = onUrlUpdate.mock.calls.at(-1)?.[0];
      expect(update?.searchParams.get('settingsTab')).toBe('profile');
    });
  });

  it('falls back to the first enabled tab for an unknown deep-linked tab', async () => {
    const onUrlUpdate = vi.fn<OnUrlUpdateFunction>();

    function UnknownTabHarness() {
      const [activeTab, setActiveTab] = useState('not_a_tab');
      return (
        <Dialog open>
          <SettingsDialogShell
            activeTab={activeTab}
            navItems={navItems}
            onActiveTabChange={setActiveTab}
          >
            <div data-testid="active-tab">{activeTab}</div>
          </SettingsDialogShell>
        </Dialog>
      );
    }

    render(<UnknownTabHarness />, {
      wrapper: withNuqsTestingAdapter({
        onUrlUpdate,
        searchParams: '?settingsTab=not_a_tab',
      }),
    });

    await waitFor(() =>
      expect(screen.getByTestId('active-tab')).toHaveTextContent('profile')
    );
    expect(onUrlUpdate).not.toHaveBeenCalled();
  });

  it('does not handle navigation shortcuts outside the dialog content', () => {
    renderShell();

    fireEvent.keyDown(document, { altKey: true, key: 'ArrowDown' });

    expect(screen.getByTestId('active-tab')).toHaveTextContent('profile');
  });

  it('does not move sections while typing in editable fields', () => {
    renderShell();

    const editableInput = screen.getByLabelText('Editable field');
    editableInput.focus();

    fireEvent.keyDown(editableInput, { altKey: true, key: 'ArrowDown' });

    expect(screen.getByTestId('active-tab')).toHaveTextContent('profile');
  });
});
