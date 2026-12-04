// @vitest-environment jsdom
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOW, QA_DOCS, qaDoc, renderDocsHome } from './docs-test-harness';

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  replace: vi.fn(),
  push: vi.fn(),
  list: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  usePathname: () => '/personal/documents',
  useSearchParams: () => mocks.search,
}));

vi.mock('@tuturuuu/internal-api/documents', () => ({
  listWorkspaceDocuments: mocks.list,
  deleteWorkspaceDocument: vi.fn(),
  updateWorkspaceDocument: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  createWorkspaceDocument: vi.fn(),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

beforeEach(() => {
  mocks.search = new URLSearchParams();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  mocks.list.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DocsHome', () => {
  it('lists docs by edit day with type, owner, time and personal links', () => {
    renderDocsHome();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Docs' })
    ).toBeTruthy();
    const today = screen.getByRole('region', { name: 'Today' });
    const plan = within(today).getByRole('link', { name: 'QA weekly plan' });
    expect(plan.getAttribute('href')).toBe('/personal/documents/plan');
    // Every doc in a personal space is the viewer's, so no owner is named.
    expect(within(today).queryByText('You')).toBeNull();
    expect(within(today).getAllByText('Edited 1 hour ago').length).toBe(2);
    expect(
      today.querySelectorAll('[data-doc-type="meeting"]').length
    ).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: 'Earlier' })).toBeTruthy();
    // The server page already read this list.
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('offers only All and Meetings in a personal workspace', () => {
    renderDocsHome();
    const filters = screen.getByRole('radiogroup', { name: 'Show' });
    expect(
      within(filters)
        .getAllByRole('radio')
        .map((item) => item.textContent)
    ).toEqual(['All', 'Meetings']);
  });

  it('narrows to meeting docs and offers a way back from an empty filter', () => {
    mocks.search = new URLSearchParams('filter=meetings');
    const { unmount } = renderDocsHome();
    expect(screen.getByRole('link', { name: 'QA sync notes' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'QA weekly plan' })).toBeNull();
    unmount();

    renderDocsHome({
      initial: { search: '', documents: [qaDoc('plain')], total: 1 },
    });
    expect(screen.getByText('No meeting docs yet')).toBeTruthy();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    fireEvent.click(screen.getByRole('button', { name: 'Show all docs' }));
    // List options only reshape loaded docs, so no server round trip runs.
    expect(replaceState).toHaveBeenCalledWith(null, '', '/personal/documents');
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('names owners in a team space', () => {
    renderDocsHome({ personal: false, routeWsId: 'qa-team' });
    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getAllByText('You').length).toBeGreaterThan(0);
  });

  it('advances relative times every minute and when the tab returns', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      renderDocsHome();
      const plan = screen.getByRole('link', { name: 'QA weekly plan' });
      const row = plan.closest('li') as HTMLElement;
      expect(within(row).getAllByText('Edited 1 hour ago').length).toBe(2);

      vi.spyOn(Date, 'now').mockReturnValue(NOW + 3_600_000);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(within(row).getAllByText('Edited 2 hours ago').length).toBe(2);

      vi.spyOn(Date, 'now').mockReturnValue(NOW + 2 * 3_600_000);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(within(row).getAllByText('Edited 3 hours ago').length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps team filters and ignores ownership filters in a personal space', () => {
    mocks.search = new URLSearchParams('filter=shared');
    const { unmount } = renderDocsHome();
    // A personal space has no "from others" view, so every doc stays listed.
    expect(screen.getByRole('link', { name: 'QA weekly plan' })).toBeTruthy();
    unmount();

    renderDocsHome({ personal: false, routeWsId: 'qa-team' });
    expect(screen.getByText('No docs from other members yet')).toBeTruthy();
    expect(
      within(screen.getByRole('radiogroup', { name: 'Show' })).getAllByRole(
        'radio'
      )
    ).toHaveLength(4);
  });

  it('shows cards in one gallery for the grid layout', () => {
    mocks.search = new URLSearchParams('view=grid');
    renderDocsHome();
    expect(screen.queryByRole('region', { name: 'Today' })).toBeNull();
    expect(screen.getByRole('region', { name: 'All docs' })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(QA_DOCS.length);
  });

  it('sorts by name when asked', () => {
    mocks.search = new URLSearchParams('sort=name');
    renderDocsHome();
    const titles = screen
      .getAllByRole('link')
      .filter((link) => link.hasAttribute('data-docs-item'))
      .map((link) => link.textContent);
    expect(titles).toEqual(['QA archive', 'QA sync notes', 'QA weekly plan']);
  });

  it('invites the first doc with a create action that opens a dialog', () => {
    renderDocsHome({ initial: { search: '', documents: [], total: 0 } });
    const empty = screen.getByRole('heading', {
      level: 2,
      name: 'Start your first doc',
    });
    const region = empty.closest('[data-slot="empty"]') as HTMLElement;
    fireEvent.click(
      within(region).getByRole('button', { name: 'New document' })
    );
    expect(
      screen.getByRole('dialog', { name: 'Create document' })
    ).toBeTruthy();
    expect(screen.getByLabelText('Document name')).toBeTruthy();
  });

  it('names a search with no match', () => {
    mocks.search = new URLSearchParams('search=zebra');
    renderDocsHome({ initial: { search: 'zebra', documents: [], total: 0 } });
    expect(screen.getByText('No docs match “zebra”')).toBeTruthy();
  });

  it('shows a layout-shaped skeleton while the list loads', () => {
    mocks.list.mockReturnValue(new Promise(() => {}));
    renderDocsHome({ initial: null });
    expect(screen.getByText('Loading docs')).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledWith('ws-qa', {
      search: '',
      limit: 100,
    });
  });

  it('names a failed load and retries it', async () => {
    mocks.list.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderDocsHome({ initial: null });
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText("You're offline")).toBeTruthy();

    mocks.list.mockResolvedValueOnce({
      data: QA_DOCS,
      pagination: { filteredTotal: 3, limit: 100, offset: 0 },
    });
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('link', { name: 'QA weekly plan' })
    ).toBeTruthy();
  });

  it('says when only the most recent page is shown', () => {
    renderDocsHome({
      initial: { search: '', documents: QA_DOCS, total: 240 },
    });
    expect(screen.getByText('Showing the 3 most recent docs')).toBeTruthy();
  });

  it('moves focus between docs with arrow keys', () => {
    renderDocsHome();
    const links = screen
      .getAllByRole('link')
      .filter((link) => link.hasAttribute('data-docs-item'));
    links[0]?.focus();
    fireEvent.keyDown(links[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(links[1]);
    fireEvent.keyDown(links[1] as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(links.at(-1));
  });

  it('jumps to search with the slash key', async () => {
    renderDocsHome();
    fireEvent.keyDown(document.body, { key: '/' });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: 'Search docs' })
      )
    );
  });
});
