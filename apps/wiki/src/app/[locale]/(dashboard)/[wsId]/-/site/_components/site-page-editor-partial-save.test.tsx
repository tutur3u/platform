// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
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

  it('keeps uncertain B failure guarded when a delayed refresh for earlier Save A arrives', async () => {
    let rejectBlockB!: (error: Error) => void;
    const client = new QueryClient();
    const view = render(buildTree(client));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save A succeeds, while its router.refresh() prop delivery is delayed.
    fireEvent.change(titleInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    // Save B commits entry B, user reverts to A while block B is pending, then block B fails.
    api.updateWorkspaceExternalProjectBlock.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectBlockB = reject;
        })
    );
    fireEvent.change(titleInput, { target: { value: 'B' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenNthCalledWith(
        2,
        'ws-1',
        'entry-1',
        { title: 'B', slug: 'kyrian', summary: null }
      )
    );
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(2)
    );

    fireEvent.change(titleInput, { target: { value: 'A' } });
    rejectBlockB(new Error('block B failed'));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    // Delayed stale refresh from Save A must not clear uncertainty or drop the guard.
    view.rerender(buildTree(client, { ...BASE_PAGE, title: 'A' }, BASE_BODY));
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(routerMocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('A');

    // Retrying Save and publish writes A before publishing.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenNthCalledWith(
      3,
      'ws-1',
      'entry-1',
      { title: 'A', slug: 'kyrian', summary: null }
    );
    const entryOrder =
      api.updateWorkspaceExternalProjectEntry.mock.invocationCallOrder[2]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(entryOrder).toBeLessThan(publishOrder);
  });

  it('retains a newly created blockId so clearing Markdown after failed publish updates that block before publishing', async () => {
    let rejectPublish!: (error: Error) => void;
    api.createWorkspaceExternalProjectBlock.mockResolvedValueOnce({
      id: 'new-block-1',
    });
    api.publishWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPublish = reject;
        })
    );

    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Enter A and Save and publish: block is created as new-block-1, publish stays pending.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );

    // Clear Markdown while publish is pending, then fail publish.
    fireEvent.change(mdInput, { target: { value: '' } });
    rejectPublish(new Error('publish failed'));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    // Even if stale null-block props rerender, created blockId is retained.
    view.rerender(buildTree(client, BASE_PAGE, emptyBody));

    // Retry Save and publish updates new-block-1 to empty before publishing, with no 2nd create.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'new-block-1',
      { content: { markdown: '' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[0]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    expect(blockOrder).toBeLessThan(publishOrder);

    await waitFor(() => expect(isSaveDisabled()).toBe(true));
    expect(fireEvent.click(backLink)).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('ignores an in-flight failure from a previous entry after switching page.id', async () => {
    let rejectEntry1!: (error: Error) => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectEntry1 = reject;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, BASE_BODY));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    fireEvent.change(titleInput, { target: { value: 'Entry 1 Draft' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );

    // Switch to entry-2 while entry-1's save is still pending.
    const secondPage: SitePage = {
      ...BASE_PAGE,
      id: 'entry-2',
      title: 'Second',
      slug: 'second',
    };
    const secondBody: SitePageBody = {
      blockId: 'md-2',
      markdown: 'Second body',
      otherBlocks: 0,
    };
    view.rerender(buildTree(client, secondPage, secondBody));
    expect(titleInput.value).toBe('Second');
    expect(isSaveDisabled()).toBe(true);
    expect(fireEvent.click(backLink)).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // Rejecting entry-1's stale request must not dirty or guard entry-2.
    await act(async () => {
      rejectEntry1(new Error('entry-1 failed'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(isSaveDisabled()).toBe(true);
    expect(titleInput.value).toBe('Second');
    expect(routerMocks.refresh).not.toHaveBeenCalled();
    expect(fireEvent.click(backLink)).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('tracks an in-flight write across a 1 -> 2 -> 1 round trip and saves visible Body before publishing', async () => {
    let resolveBlockFirst!: () => void;
    api.updateWorkspaceExternalProjectBlock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveBlockFirst = resolve;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, BASE_BODY));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Edit Markdown to First and click Save; entry commits, block stays pending.
    fireEvent.change(mdInput, { target: { value: 'First' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
        'ws-1',
        'md',
        { content: { markdown: 'First' } }
      )
    );

    // Switch to entry-2: entry-2 stays clean and unguarded.
    const secondPage: SitePage = {
      ...BASE_PAGE,
      id: 'entry-2',
      title: 'Second',
      slug: 'second',
    };
    const secondBody: SitePageBody = {
      blockId: 'md-2',
      markdown: 'Second body',
      otherBlocks: 0,
    };
    view.rerender(buildTree(client, secondPage, secondBody));
    expect(mdInput.value).toBe('Second body');
    expect(isSaveDisabled()).toBe(true);
    expect(fireEvent.click(backLink)).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // Return to entry-1 with Body still stored while First is still in flight.
    view.rerender(buildTree(client, BASE_PAGE, BASE_BODY));
    expect(mdInput.value).toBe('Body');
    const publishButton = screen.getByRole('button', { name: 'Publish' });
    expect((publishButton as HTMLButtonElement).disabled).toBe(true);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(mdInput.value).toBe('Body');

    // Original First block write commits: entry-1 becomes dirty/guarded and refreshes.
    resolveBlockFirst();
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(mdInput.value).toBe('Body');

    // Publishing writes visible Body before calling publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'md',
      { content: { markdown: 'Body' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[1]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('reconciles a fresh external B refresh after local Save A settled and writes A before publishing', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, BASE_BODY));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Local Save A succeeds and its refresh with A settles.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    const pageAfterA: SitePage = {
      ...BASE_PAGE,
      updatedAt: '2026-12-19T00:01:00Z',
    };
    const bodyAfterA: SitePageBody = { ...BASE_BODY, markdown: 'A' };
    view.rerender(buildTree(client, pageAfterA, bodyAfterA));
    expect(mdInput.value).toBe('A');
    expect(isSaveDisabled()).toBe(true);

    // Another tab saves B and this tab refreshes with newer props carrying B.
    const pageAfterB: SitePage = {
      ...BASE_PAGE,
      updatedAt: '2026-12-19T00:02:00Z',
    };
    const bodyAfterB: SitePageBody = { ...BASE_BODY, markdown: 'B' };
    view.rerender(buildTree(client, pageAfterB, bodyAfterB));
    expect(mdInput.value).toBe('A');
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(mdInput.value).toBe('A');

    // Publishing writes visible A before calling publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'md',
      { content: { markdown: 'A' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[1]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('fails closed when delayed Save A refresh arrives after Save B committed and publish failed', async () => {
    let rejectPublish!: (error: Error) => void;
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, BASE_BODY));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save A succeeds, while its refresh is delayed.
    fireEvent.change(titleInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    // Save B commits, user reverts to A while publish is pending, then publish fails.
    api.publishWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPublish = reject;
        })
    );
    fireEvent.change(titleInput, { target: { value: 'B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    fireEvent.change(titleInput, { target: { value: 'A' } });
    rejectPublish(new Error('publish B failed'));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    // Delayed refresh A must not overwrite confirmed B baseline or drop guard.
    view.rerender(buildTree(client, { ...BASE_PAGE, title: 'A' }, BASE_BODY));
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('A');

    // Retry writes A strictly before the second publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenNthCalledWith(
      3,
      'ws-1',
      'entry-1',
      { title: 'A', slug: 'kyrian', summary: null }
    );
    const entryOrder =
      api.updateWorkspaceExternalProjectEntry.mock.invocationCallOrder[2]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    expect(entryOrder).toBeLessThan(publishOrder);
  });
});
