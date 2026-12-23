import { cleanup, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Structure } from './structure';

const mounted = vi.fn();
function Page() {
  useEffect(() => mounted(), []);
  return <p>Page</p>;
}

function Frame({ topRow }: { topRow?: React.ReactNode }) {
  return (
    <Structure
      isCollapsed={false}
      setIsCollapsed={() => {}}
      sidebarContent={<a href="/x">Dashboard</a>}
      sidebarUtility={<button type="button">Settings</button>}
      userPopover={<button type="button">Account</button>}
      notificationPopover={<span>Notifications host</span>}
      feedbackButton={<span>Feedback host</span>}
      topRow={topRow}
    >
      <Page />
    </Structure>
  );
}
const part = (slot: string) => document.querySelector(`[data-slot="${slot}"]`);

beforeEach(() => {
  mounted.mockClear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Structure top row', () => {
  it('changes nothing for a page without one', () => {
    render(<Frame />);
    expect(part('app-sidebar')).not.toBeNull();
    expect(part('mobile-top-bar')).not.toBeNull();
    expect(part('page-top-row')).toBeNull();
    expect(document.querySelector('main')?.getAttribute('style')).not.toContain(
      '--page-top-row-offset'
    );
  });

  it('replaces the sidebar and keeps settings and account in reach', () => {
    render(<Frame topRow={<button type="button">Workspace</button>} />);
    expect(part('app-sidebar')).toBeNull();
    expect(part('mobile-top-bar')).toBeNull();
    const row = within(part('page-top-row') as HTMLElement);
    expect(row.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Workspace',
      'Settings',
      'Account',
    ]);
    // The account menu opens these, so each must exist exactly once.
    expect(row.getAllByText(/ host$/)).toHaveLength(2);
    expect(screen.queryByText('Dashboard')).toBeNull();
  });

  it('gives narrow pages the height of the row, also when it replaces a sidebar', () => {
    const height = () =>
      document
        .querySelector('main')
        ?.style.getPropertyValue('--mobile-nav-height');
    const view = render(<Frame topRow={<i />} />);
    expect(height()).toBe('3rem');
    view.rerender(<Frame />);
    expect(height()).toBe('0px');
    view.rerender(<Frame topRow={<i />} />);
    expect(height()).toBe('3rem');
  });

  it('keeps the page and its state when the row appears or goes', () => {
    const view = render(<Frame />);
    view.rerender(<Frame topRow={<i />} />);
    view.rerender(<Frame />);
    expect(mounted).toHaveBeenCalledTimes(1);
  });
});
