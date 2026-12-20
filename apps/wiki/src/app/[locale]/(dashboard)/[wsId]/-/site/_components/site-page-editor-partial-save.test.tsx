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

const api = vi.hoisted(() => ({
  createWorkspaceExternalProjectAsset: vi.fn(),
  createWorkspaceExternalProjectBlock: vi.fn(),
  createWorkspaceExternalProjectEntry: vi.fn(),
  deleteWorkspaceExternalProjectEntry: vi.fn(),
  getWorkspaceExternalProjectStudio: vi.fn(),
  publishWorkspaceExternalProjectEntry: vi.fn(),
  updateWorkspaceExternalProjectBlock: vi.fn(),
  updateWorkspaceExternalProjectEntry: vi.fn(),
  uploadWorkspaceExternalProjectAssetFile: vi.fn(),
}));

const routerMocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/external-projects', () => api);

vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
  useRouter: () => routerMocks,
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

const BASE_PAGE: SitePage = {
  id: 'entry-1',
  sectionId: 'characters',
  title: 'Original',
  slug: 'kyrian',
  summary: '',
  status: 'draft',
  sortOrder: 0,
  updatedAt: '2026-12-19T00:00:00Z',
};

const BASE_BODY: SitePageBody = {
  blockId: 'md',
  markdown: 'Body',
  otherBlocks: 0,
};

function buildTree(
  client: QueryClient,
  page: SitePage = BASE_PAGE,
  body: SitePageBody = BASE_BODY
) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <SitePageEditor
          body={body}
          collectionType="characters"
          editsBody
          images={[]}
          page={page}
          section={{ id: 'characters', title: 'Characters' }}
          siteEditorHref={null}
          ws="fysh"
          wsId="ws-1"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.updateWorkspaceExternalProjectEntry.mockResolvedValue({});
  api.updateWorkspaceExternalProjectBlock.mockResolvedValue({});
  api.publishWorkspaceExternalProjectEntry.mockResolvedValue({});
});

afterEach(cleanup);

describe('SitePageEditor partial-save reconciliation', () => {
  it('stays guarded and saves Original before publishing after a partial split-write failure and same-entry refresh', async () => {
    let rejectBlock!: (error: Error) => void;
    api.updateWorkspaceExternalProjectBlock.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectBlock = reject;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save A: entry write commits A, then block write stays pending.
    fireEvent.change(titleInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledWith(
        'ws-1',
        'entry-1',
        { title: 'A', slug: 'kyrian', summary: null }
      )
    );
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );

    // Revert title to Original while the block write is pending, then fail it.
    fireEvent.change(titleInput, { target: { value: 'Original' } });
    rejectBlock(new Error('block write failed'));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    // Uncertain save keeps navigation guarded and Save/Publish retryable.
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(routerMocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('Original');

    // Same-entry refresh returning A reconciles baseline without losing Original.
    view.rerender(buildTree(client, { ...BASE_PAGE, title: 'A' }, BASE_BODY));
    expect(titleInput.value).toBe('Original');
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('Original');

    // Retry Save and publish writes Original before publishing.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledWith(
        'ws-1',
        'entry-1',
        'publish'
      )
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'entry-1',
      { title: 'Original', slug: 'kyrian', summary: null }
    );
    const entryOrder =
      api.updateWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(entryOrder).toBeLessThan(publishOrder);

    await waitFor(() => expect(isSaveDisabled()).toBe(true));
    expect(fireEvent.click(backLink)).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps Original guarded and resaves it when publish fails after Save A committed', async () => {
    let rejectPublish!: (error: Error) => void;
    api.publishWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPublish = reject;
        })
    );

    const client = new QueryClient();
    render(buildTree(client));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    fireEvent.change(titleInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );

    // Revert to Original while publish is pending, then reject publish.
    fireEvent.change(titleInput, { target: { value: 'Original' } });
    rejectPublish(new Error('publish refused'));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('Original');

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'entry-1',
      { title: 'Original', slug: 'kyrian', summary: null }
    );
  });
});
