// @vitest-environment jsdom
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MESSAGES,
  NOW,
  QA_DOCS,
  qaDoc,
  renderDocsHome,
} from './docs-test-harness';

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  list: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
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

const LOCALES = Object.keys(MESSAGES) as (keyof typeof MESSAGES)[];

/**
 * Renders every list state in both locales with the shipped bundles. Any key
 * a component renders that a bundle lacks fails the test, and no raw key path
 * may reach the page.
 */
function renderGuarded(
  locale: keyof typeof MESSAGES,
  options: Parameters<typeof renderDocsHome>[0] = {}
) {
  const errors: string[] = [];
  const view = renderDocsHome({
    locale,
    onIntlError: (error) => errors.push(error.message),
    ...options,
  });
  return { ...view, errors };
}

function expectNoRawKeys() {
  expect(document.body.textContent ?? '').not.toMatch(
    /\b(docs-list|documents|docs-markdown|ws-documents)\.[a-z_-]+/
  );
}

beforeEach(() => {
  mocks.search = new URLSearchParams();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  mocks.list.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(LOCALES)('Docs list rendered keys (%s)', (locale) => {
  it('resolves every key in the list, menu and dialogs', () => {
    const { errors } = renderGuarded(locale, {
      personal: false,
      routeWsId: 'qa-team',
      initial: {
        search: '',
        documents: [
          ...QA_DOCS,
          qaDoc('untitled', { name: null, is_public: true }),
          qaDoc('meet', { name: '', source: 'meeting' }),
        ],
        total: 99,
      },
    });
    const trigger = screen.getAllByRole('button', {
      name: /QA weekly plan/,
    })[0] as HTMLElement;
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(3);
    fireEvent.click(within(menu).getAllByRole('menuitem')[1] as HTMLElement);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expectNoRawKeys();
    expect(errors).toEqual([]);
  });

  it.each([
    ['first run', '', []],
    ['search miss', 'zebra', []],
  ] as const)('resolves the %s state', (_name, search, documents) => {
    mocks.search = new URLSearchParams(search ? { search } : {});
    const { errors } = renderGuarded(locale, {
      initial: { search, documents: [...documents], total: 0 },
    });
    fireEvent.click(screen.getAllByRole('button')[1] as HTMLElement);
    expectNoRawKeys();
    expect(errors).toEqual([]);
  });

  it('resolves filter, grid, loading and error states', async () => {
    for (const filter of ['mine', 'shared', 'meetings']) {
      mocks.search = new URLSearchParams({ filter, view: 'grid' });
      const { errors, unmount } = renderGuarded(locale, {
        personal: false,
        initial: { search: '', documents: [], total: 0 },
      });
      expectNoRawKeys();
      expect(errors).toEqual([]);
      unmount();
    }

    mocks.search = new URLSearchParams();
    mocks.list.mockReturnValueOnce(new Promise(() => {}));
    const loading = renderGuarded(locale, { initial: null });
    expectNoRawKeys();
    expect(loading.errors).toEqual([]);
    loading.unmount();

    mocks.list.mockRejectedValueOnce(new Error('QA failure'));
    const failed = renderGuarded(locale, { initial: null });
    await screen.findByRole('alert');
    expectNoRawKeys();
    expect(failed.errors).toEqual([]);
  });
});
