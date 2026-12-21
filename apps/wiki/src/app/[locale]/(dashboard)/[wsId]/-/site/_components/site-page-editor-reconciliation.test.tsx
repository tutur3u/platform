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

describe('SitePageEditor refresh reconciliation', () => {
  it('rejects a delayed older A refresh after newer B refresh arrived and writes A before publishing', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save A (hold refresh A), then Save B and deliver newer B (00:02) first.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    fireEvent.change(mdInput, { target: { value: 'B' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    const pageB: SitePage = {
      ...BASE_PAGE,
      updatedAt: '2026-12-19T00:02:00Z',
    };
    const bodyB: SitePageBody = { ...BASE_BODY, markdown: 'B' };
    view.rerender(buildTree(client, pageB, bodyB));
    expect(isSaveDisabled()).toBe(true);

    // Edit input back to A (dirty against B), then deliver delayed older A (00:01).
    fireEvent.change(mdInput, { target: { value: 'A' } });
    expect(isSaveDisabled()).toBe(false);

    const pageA: SitePage = {
      ...BASE_PAGE,
      updatedAt: '2026-12-19T00:01:00Z',
    };
    const bodyA: SitePageBody = { ...BASE_BODY, markdown: 'A' };
    view.rerender(buildTree(client, pageA, bodyA));

    // Older A refresh must not roll back baseline B or drop the guard.
    expect(mdInput.value).toBe('A');
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(mdInput.value).toBe('A');

    // Publishing writes A strictly before calling publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenNthCalledWith(
      3,
      'ws-1',
      'md',
      { content: { markdown: 'A' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[2]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('fails closed on reversed B then A delivery even when updatedAt is identical', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save A (hold refresh A), then Save B and deliver B with unchanged updatedAt.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    fireEvent.change(mdInput, { target: { value: 'B' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    view.rerender(
      buildTree(client, { ...BASE_PAGE }, { ...BASE_BODY, markdown: 'B' })
    );
    expect(isSaveDisabled()).toBe(true);

    // Edit back to A, then deliver delayed A with the same updatedAt.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    expect(isSaveDisabled()).toBe(false);
    view.rerender(
      buildTree(client, { ...BASE_PAGE }, { ...BASE_BODY, markdown: 'A' })
    );

    // Pending refresh count > 0 must fail closed instead of accepting stale A.
    expect(mdInput.value).toBe('A');
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenNthCalledWith(
      3,
      'ws-1',
      'md',
      { content: { markdown: 'A' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[2]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('defers an external B refresh arriving during a held clean Publish and reconciles on rejection', async () => {
    let rejectPublish!: (error: Error) => void;
    api.publishWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPublish = reject;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Start clean Publish on untouched Body and hold the publish promise.
    expect(isSaveDisabled()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();

    // Another tab saves B and fresh B props arrive while Publish is pending.
    const pageB: SitePage = {
      ...BASE_PAGE,
      updatedAt: '2026-12-19T00:02:00Z',
    };
    const bodyB: SitePageBody = { ...BASE_BODY, markdown: 'B' };
    view.rerender(buildTree(client, pageB, bodyB));

    // Reject Publish: deferred B must reconcile immediately so Body becomes dirty.
    rejectPublish(new Error('publish failed'));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(mdInput.value).toBe('Body');
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(mdInput.value).toBe('Body');

    // Retrying Publish writes visible Body strictly before the 2nd publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'md',
      { content: { markdown: 'Body' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[0]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('reconciles a fresh external restoration of Body after Save and publish A failed publish', async () => {
    let rejectPublish!: (error: Error) => void;
    api.publishWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPublish = reject;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Edit Markdown to A, Save and publish: writes succeed, publish fails.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    const publishButton = () =>
      screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
    expect(publishButton().disabled).toBe(true);
    rejectPublish(new Error('publish failed'));
    await waitFor(() => expect(publishButton().disabled).toBe(false));
    expect(isSaveDisabled()).toBe(true);
    expect(mdInput.value).toBe('A');

    // Another tab restores Body and delivers a fresh refresh with Body and newer updatedAt.
    const restoredPage: SitePage = {
      ...BASE_PAGE,
      updatedAt: '2026-12-19T00:02:00Z',
    };
    const restoredBody: SitePageBody = { ...BASE_BODY, markdown: 'Body' };
    view.rerender(buildTree(client, restoredPage, restoredBody));

    // Fresh Body delivery against baseline A must mark A dirty and guarded.
    expect(mdInput.value).toBe('A');
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(mdInput.value).toBe('A');

    // Retrying Publish writes visible A strictly before the 2nd publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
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
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('stays guarded on delayed A even after repeated matching B deliveries at equal updatedAt', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save A (hold refresh A), then Save B at equal updatedAt.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    fireEvent.change(mdInput, { target: { value: 'B' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));

    // Deliver matching B twice with fresh objects before A arrives.
    view.rerender(
      buildTree(client, { ...BASE_PAGE }, { ...BASE_BODY, markdown: 'B' })
    );
    view.rerender(
      buildTree(client, { ...BASE_PAGE }, { ...BASE_BODY, markdown: 'B' })
    );
    expect(isSaveDisabled()).toBe(true);

    // Edit back to A, then deliver delayed A at the same timestamp.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    expect(isSaveDisabled()).toBe(false);
    view.rerender(
      buildTree(client, { ...BASE_PAGE }, { ...BASE_BODY, markdown: 'A' })
    );

    // Delayed A must stay guarded and Publish must write A strictly before publishing.
    expect(mdInput.value).toBe('A');
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenNthCalledWith(
      3,
      'ws-1',
      'md',
      { content: { markdown: 'A' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[2]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('retains conflict when a second older in-flight delivery follows B during a held clean Publish', async () => {
    let rejectPublish!: (error: Error) => void;
    api.publishWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPublish = reject;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Start held clean Publish on Body @ 00:00.
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );

    // Deliver B @ 00:02, then an older Body @ 00:01 while Publish is still pending.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { ...BASE_BODY, markdown: 'B' }
      )
    );
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:01:00Z' },
        { ...BASE_BODY, markdown: 'Body' }
      )
    );

    // Reject Publish: latched conflict must keep Body dirty and guarded.
    rejectPublish(new Error('publish failed'));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(mdInput.value).toBe('Body');
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Retry writes visible Body strictly before the 2nd publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'md',
      { content: { markdown: 'Body' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[0]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('keeps entry return conflict guarded after failed publish of A when another tab restored Body', async () => {
    let rejectPublish!: (error: Error) => void;
    api.publishWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPublish = reject;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save and publish A: writes succeed, publish fails.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    const publishButton = () =>
      screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
    rejectPublish(new Error('publish failed'));
    await waitFor(() => expect(publishButton().disabled).toBe(false));

    // Switch to entry-2, then return to entry-1 with externally restored Body @ 00:02.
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
    expect(isSaveDisabled()).toBe(true);

    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { ...BASE_BODY, markdown: 'Body' }
      )
    );
    expect(mdInput.value).toBe('Body');
    expect(isSaveDisabled()).toBe(false);

    // Editing back to A must stay guarded because Body conflicted with committed A.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Publishing writes visible A strictly before the 2nd publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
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
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });
});
