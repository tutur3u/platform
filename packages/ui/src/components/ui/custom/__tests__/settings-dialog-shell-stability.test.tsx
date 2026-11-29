import '@testing-library/jest-dom';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { withNuqsTestingAdapter } from 'nuqs/adapters/testing';
import { use, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../../dialog';
import {
  SettingsDialogShell,
  type SettingsNavGroup,
} from '../settings-dialog-shell';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function TestIcon({ className }: { className?: string }) {
  return <span className={className} />;
}

const navItems: SettingsNavGroup[] = [
  {
    label: 'Account',
    items: [
      { icon: TestIcon, label: 'Profile', name: 'profile' },
      { icon: TestIcon, label: 'Security', name: 'security' },
    ],
  },
  {
    label: 'Preferences',
    items: [
      { icon: TestIcon, label: 'Appearance', name: 'appearance' },
      { icon: TestIcon, label: 'Sidebar', name: 'sidebar' },
    ],
  },
];

let releaseSidebar: () => void = () => undefined;
let sidebarReady: Promise<void> = Promise.resolve();

/** A panel that loads lazily, like a code-split settings tab. */
function SlowSidebarPanel() {
  use(sidebarReady);
  return <p>Sidebar panel</p>;
}

function Harness() {
  const [activeTab, setActiveTab] = useState('profile');
  return (
    <Dialog open>
      <SettingsDialogShell
        activeTab={activeTab}
        navItems={navItems}
        onActiveTabChange={setActiveTab}
        showOnboardingGuide={false}
      >
        {activeTab === 'sidebar' ? (
          <SlowSidebarPanel />
        ) : (
          <p>{`${activeTab} panel`}</p>
        )}
      </SettingsDialogShell>
    </Dialog>
  );
}

/**
 * Records whether the dialog root or its overlay leaves the document, which is
 * what a remount looks like and what replays the overlay's fade-in.
 */
function watchDialogFrame() {
  const overlay = document.querySelector('[data-slot="dialog-overlay"]');
  const dialog = screen.getByRole('dialog');
  const removed: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.removedNodes)
        if (node === overlay || node === dialog || node.contains(dialog))
          removed.push((node as Element).getAttribute?.('data-slot') ?? '?');
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return {
    removed,
    assertStable() {
      expect(document.querySelector('[data-slot="dialog-overlay"]')).toBe(
        overlay
      );
      expect(screen.getByRole('dialog')).toBe(dialog);
      expect(overlay).toHaveAttribute('data-state', 'open');
    },
    stop: () => observer.disconnect(),
  };
}

describe('SettingsDialogShell navigation stability', () => {
  beforeEach(() => {
    sidebarReady = new Promise((resolve) => {
      releaseSidebar = resolve;
    });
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

  it('keeps the dialog and overlay mounted while moving through sections', () => {
    render(<Harness />, {
      wrapper: withNuqsTestingAdapter({ hasMemory: true }),
    });
    const frame = watchDialogFrame();

    for (const label of ['Security', 'Appearance', 'Profile']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(
        screen.getByText(`${label.toLowerCase()} panel`)
      ).toBeInTheDocument();
      frame.assertStable();
    }

    frame.stop();
    expect(frame.removed).toEqual([]);
  });

  it('keeps the previous panel visible while the next one loads', async () => {
    render(<Harness />, {
      wrapper: withNuqsTestingAdapter({ hasMemory: true }),
    });
    const frame = watchDialogFrame();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sidebar' }));
    });
    expect(screen.getByText('profile panel')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="skeleton-card"]')).toBeNull();
    frame.assertStable();

    await act(async () => {
      releaseSidebar();
      await sidebarReady;
    });
    expect(await screen.findByText('Sidebar panel')).toBeInTheDocument();
    expect(screen.queryByText('profile panel')).toBeNull();
    frame.assertStable();

    frame.stop();
    expect(frame.removed).toEqual([]);
  });
});
