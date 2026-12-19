// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteOverview, SitePage } from '@/lib/site/site-model';
import messages from '../../../../../../../../messages/en.json';
import { SiteDesk } from './site-desk';

const actions = vi.hoisted(() => ({
  createSitePage: vi.fn(),
  deleteSitePage: vi.fn(),
  loadSite: vi.fn(),
  moveSitePages: vi.fn(),
  publishSitePage: vi.fn(),
  push: vi.fn(),
}));
vi.mock('./site-actions', () => ({
  ...actions,
  siteKeys: { site: (wsId: string) => ['wiki', wsId, 'site'] },
}));
vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
  useRouter: () => ({ push: actions.push, refresh: vi.fn() }),
}));

const page = (id: string, sortOrder: number, extra: Partial<SitePage> = {}) =>
  ({
    id,
    sectionId: 'characters',
    title: `Page ${id}`,
    slug: id,
    summary: '',
    status: 'draft',
    sortOrder,
    updatedAt: '2026-12-19T00:00:00Z',
    ...extra,
  }) satisfies SitePage;

const site: SiteOverview = {
  name: 'To Be Kyrian',
  siteUrl: 'https://example.com/',
  sections: [
    {
      id: 'characters',
      slug: 'characters',
      title: 'Characters',
      type: 'characters',
      pages: [page('a', 0, { status: 'published' }), page('b', 1)],
    },
    { id: 'lore', slug: 'lore', title: 'Lore', type: 'lore', pages: [] },
  ],
};

function renderDesk(initialSite = site) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <SiteDesk initialSite={initialSite} ws="fysh" wsId="ws-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  actions.loadSite.mockResolvedValue({
    binding: { canonical_project: null },
    collections: [],
    entries: [],
    blocks: [],
    assets: [],
  });
  actions.publishSitePage.mockResolvedValue({});
  actions.moveSitePages.mockResolvedValue(undefined);
  actions.deleteSitePage.mockResolvedValue({ id: 'b' });
  actions.createSitePage.mockResolvedValue({ id: 'new-page' });
});
afterEach(cleanup);

describe('SiteDesk', () => {
  it('shows the site, its sections and the pages of the first section in order', () => {
    renderDesk();
    expect(screen.getByRole('heading', { name: 'To Be Kyrian' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Open site/ }).getAttribute('href')
    ).toBe('https://example.com/');
    const links = screen
      .getAllByRole('link', { name: /^Page / })
      .map((link) => link.getAttribute('href'));
    expect(links).toEqual(['/fysh/-/site/a', '/fysh/-/site/b']);
    expect(screen.getByText('Published')).toBeTruthy();
    expect(screen.getByText('Draft')).toBeTruthy();
  });

  it('switches sections and shows an empty section', () => {
    renderDesk();
    fireEvent.click(screen.getByRole('button', { name: /Lore/ }));
    expect(screen.getByText('No pages')).toBeTruthy();
  });

  it('moves a page with dense positions and disables moves at the edges', async () => {
    renderDesk();
    const up = screen.getByRole('button', { name: 'Move Page a up' });
    expect((up as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Move Page a down' }));
    await waitFor(() =>
      expect(actions.moveSitePages).toHaveBeenCalledWith('ws-1', [
        { id: 'b', sortOrder: 0 },
        { id: 'a', sortOrder: 1 },
      ])
    );
  });

  it('creates a page with a slug from its title and opens it', async () => {
    renderDesk();
    fireEvent.click(screen.getByRole('button', { name: 'New page' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Title'), {
      target: { value: 'Đền thờ' },
    });
    expect(
      (within(dialog).getByLabelText('URL path') as HTMLInputElement).value
    ).toBe('den-tho');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(actions.createSitePage).toHaveBeenCalledWith(
        'ws-1',
        'characters',
        { title: 'Đền thờ', slug: 'den-tho' },
        2
      )
    );
    await waitFor(() =>
      expect(actions.push).toHaveBeenCalledWith('/fysh/-/site/new-page')
    );
  });

  it('refuses a path another page of the section already uses', async () => {
    renderDesk();
    fireEvent.click(screen.getByRole('button', { name: 'New page' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Title'), {
      target: { value: 'A' },
    });
    expect(within(dialog).getByRole('alert').textContent).toContain(
      'Another page'
    );
    expect(
      (
        within(dialog).getByRole('button', {
          name: 'Create',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it('shows an empty state when the site defines no sections', () => {
    renderDesk({ ...site, sections: [] });
    expect(screen.getByText('No sections yet')).toBeTruthy();
  });
});
