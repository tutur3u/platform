import '@testing-library/jest-dom';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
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

import { SettingsSection } from '../settings-section';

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

  it('keeps one page heading and preserves distinct section headings and actions', () => {
    renderShell(undefined, {
      content: (
        <>
          <SettingsSection
            title="Profile"
            description="Manage profile"
            action={<button type="button">Edit profile</button>}
          >
            <p>Current profile</p>
          </SettingsSection>
          <SettingsSection
            title="Display name"
            description="Shown to teammates"
          >
            <p>Current name</p>
          </SettingsSection>
        </>
      ),
    });
    expect(screen.getAllByRole('heading', { name: 'Profile' })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Display name' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit profile' })).toBeVisible();
  });

  it('renders an inset desktop dialog with fullscreen mobile defaults', () => {
    renderShell();

    const dialog = screen.getByRole('dialog');
    const className = dialog.getAttribute('class') ?? '';

    expect(dialog).toHaveClass('h-dvh');
    expect(dialog).toHaveClass('w-screen');
    expect(dialog).toHaveClass('bg-background');
    expect(dialog).toHaveClass(
      'rounded-none',
      'md:inset-8',
      'md:rounded-2xl',
      'md:h-auto',
      'md:w-auto'
    );
    expect(className).not.toMatch(/animate-in|fade-in|zoom-in|slide-in/);
    expect(
      screen.getAllByRole('button', { name: 'settings.back_to_app' }).length
    ).toBeGreaterThan(0);
  });

  it('keeps the mobile selector first, closes with an X, and uses compact padding', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: true,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
    }));

    renderShell();

    const selector = screen.getByRole('combobox');
    const closeIcon = screen.getByTestId('settings-mobile-close-icon');
    const closeButton = closeIcon.closest('button');

    expect(closeButton).toHaveAccessibleName('common.close');
    expect(
      selector.compareDocumentPosition(closeButton as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(closeButton?.parentElement).toHaveClass('px-2');
    expect(
      screen.getByTestId('active-tab').parentElement?.parentElement
    ).toHaveClass('px-4', 'md:px-10');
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

  it('shows every group as a fixed label with its tabs listed', () => {
    renderShell();

    expect(
      screen.queryByRole('button', { name: 'Preferences' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('Preferences')).toBeVisible();
    expect(screen.getByText('Appearance')).toBeVisible();
    expect(screen.getByText('Forms')).toBeVisible();
  });

  it('appends the onboarding guide unless a picker turns it off', () => {
    renderShell();
    expect(
      screen.getByRole('button', { name: 'onboarding_guide.title' })
    ).toBeVisible();
    cleanup();
    renderShell(undefined, { showOnboardingGuide: false });
    expect(
      screen.queryByRole('button', { name: 'onboarding_guide.title' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Appearance' })).toBeVisible();
  });

  it('hides a group label that only repeats its single item', () => {
    renderShell(undefined, {
      navItems: [
        {
          label: 'Forms',
          items: [{ icon: TestIcon, label: 'Forms', name: 'forms' }],
        },
      ],
    });

    expect(
      screen.getByRole('dialog').querySelector('[data-sidebar="group-label"]')
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Forms' })).toBeVisible();
  });

  it('can replace the active group crumb with an interactive context control', () => {
    renderShell(<button type="button">Switch workspace</button>);

    const breadcrumb = screen.getByTestId('settings-active-group-breadcrumb');

    expect(breadcrumb).toContainElement(
      screen.getByRole('button', { name: 'Switch workspace' })
    );
    expect(breadcrumb).not.toHaveTextContent('Account');
  });

  it('drops the breadcrumb trail when a dialog turns it off', () => {
    renderShell(undefined, { showBreadcrumb: false });

    const header = document.querySelector('[data-settings-pane="header"]');
    expect(header?.querySelector('[data-slot="breadcrumb"]')).toBeNull();
    expect(
      screen.queryByTestId('settings-active-group-breadcrumb')
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId('settings-mobile-close-icon')
    ).toBeInTheDocument();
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

  it('can hide the shell content header for page-like settings sections', () => {
    renderShell();

    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { altKey: true, key: 'End' });

    expect(screen.getByTestId('active-tab')).toHaveTextContent('forms');
    expect(screen.getAllByText('Forms').length).toBeGreaterThan(0);
    expect(screen.queryByText('Forms settings')).not.toBeInTheDocument();
  });
});
