// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SitePage, SitePageBody } from '@/lib/site/site-model';
import messages from '../../../../../../../../messages/en.json';
import { SitePageEditor } from './site-page-editor';

const actions = vi.hoisted(() => ({
  addSitePageImage: vi.fn(),
  publishSitePage: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  saveSitePage: vi.fn(),
  setSitePageCover: vi.fn(),
}));
vi.mock('./site-actions', () => actions);
vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
  useRouter: () => ({ push: actions.push, refresh: actions.refresh }),
}));
vi.mock('@tuturuuu/ui/wiki/wiki-markdown-editor', () => ({
  WikiMarkdownEditor: (props: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Markdown"
      onChange={(event) => props.onChange(event.target.value)}
      value={props.value}
    />
  ),
}));

const page: SitePage = {
  id: 'entry-1',
  sectionId: 'characters',
  title: 'Kyrian',
  slug: 'kyrian',
  summary: '',
  status: 'published',
  sortOrder: 0,
  updatedAt: '2026-12-19T00:00:00Z',
};

function renderEditor(body: SitePageBody, editsBody: boolean) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <SitePageEditor
          body={body}
          collectionType="characters"
          editsBody={editsBody}
          images={[]}
          page={page}
          section={{ id: 'characters', title: 'Characters' }}
          siteEditorHref="https://example.com/admin/entry-1"
          ws="fysh"
          wsId="ws-1"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  actions.saveSitePage.mockResolvedValue(undefined);
  actions.publishSitePage.mockResolvedValue({});
});
afterEach(cleanup);

describe('SitePageEditor', () => {
  it('leaves structured pages to the site editor and edits only the fields', async () => {
    renderEditor({ blockId: null, markdown: '', otherBlocks: 12 }, false);
    expect(screen.queryByLabelText('Markdown')).toBeNull();
    expect(screen.queryByText('Images')).toBeNull();
    expect(
      screen
        .getByRole('link', { name: /Edit in the site editor/ })
        .getAttribute('href')
    ).toBe('https://example.com/admin/entry-1');

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Kyrian Vale' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(actions.publishSitePage).toHaveBeenCalledWith(
        'ws-1',
        'entry-1',
        true
      )
    );
    expect(actions.saveSitePage).toHaveBeenCalledWith(
      'ws-1',
      'entry-1',
      { title: 'Kyrian Vale', slug: 'kyrian', summary: '' },
      { blockId: null, markdown: '', otherBlocks: 12 }
    );
  });

  it('saves the Markdown body of a Markdown page without publishing', async () => {
    renderEditor({ blockId: 'md', markdown: 'Old', otherBlocks: 0 }, true);
    fireEvent.change(screen.getByLabelText('Markdown'), {
      target: { value: 'New body' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(actions.saveSitePage).toHaveBeenCalledWith(
        'ws-1',
        'entry-1',
        { title: 'Kyrian', slug: 'kyrian', summary: '' },
        { blockId: 'md', markdown: 'New body', otherBlocks: 0 },
        expect.objectContaining({
          beforeBlockWrite: expect.any(Function),
          editsBody: true,
        })
      )
    );
    expect(actions.publishSitePage).not.toHaveBeenCalled();
    await waitFor(() => expect(actions.refresh).toHaveBeenCalled());
  });

  it('republishes an unchanged page without saving', async () => {
    renderEditor({ blockId: 'md', markdown: 'Body', otherBlocks: 0 }, true);
    expect(
      (screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(actions.publishSitePage).toHaveBeenCalled());
    expect(actions.saveSitePage).not.toHaveBeenCalled();
  });

  it('keeps navigation and unload guarded during pending and failed saves until the latest edit is confirmed', async () => {
    let resolveSaveA!: () => void;
    actions.saveSitePage.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSaveA = resolve;
        })
    );

    renderEditor({ blockId: 'md', markdown: 'Body', otherBlocks: 0 }, true);
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Start deferred Save A.
    fireEvent.change(titleInput, { target: { value: 'Kyrian A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(actions.saveSitePage).toHaveBeenCalledTimes(1));
    expect(isSaveDisabled()).toBe(true);

    // While Save A is in-flight, unload and later edit B stay guarded.
    const unloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);

    fireEvent.change(titleInput, { target: { value: 'Kyrian B' } });
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(actions.push).not.toHaveBeenCalled();

    // Cancelling preserves edit B.
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(titleInput.value).toBe('Kyrian B');

    // Resolving Save A only confirms A, so edit B remains dirty and guarded.
    resolveSaveA();
    await waitFor(() => expect(actions.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('Kyrian B');

    // A failed save of B keeps B guarded; explicit discard navigates once.
    actions.saveSitePage.mockRejectedValueOnce(new Error('save failed'));
    fireEvent.click(saveButton);
    await waitFor(() => expect(actions.saveSitePage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(actions.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(actions.push).toHaveBeenCalledTimes(1);
    expect(actions.push).toHaveBeenCalledWith('/fysh/-/site');
  });

  it('clears the unsaved guard once the saved snapshot matches current inputs', async () => {
    renderEditor({ blockId: 'md', markdown: 'Body', otherBlocks: 0 }, true);
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    fireEvent.change(titleInput, { target: { value: 'Kyrian Saved' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(actions.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    expect(fireEvent.click(backLink)).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
