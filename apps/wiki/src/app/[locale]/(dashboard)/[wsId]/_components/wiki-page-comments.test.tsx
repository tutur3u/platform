// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { WikiComment } from '@tuturuuu/internal-api/wiki';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../messages/en.json';
import { WikiPageComments } from './wiki-page-comments';

const api = vi.hoisted(() => ({
  listComments: vi.fn(),
  addComment: vi.fn(),
  setCommentResolved: vi.fn(),
  deleteComment: vi.fn(),
}));

vi.mock('./wiki-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./wiki-queries')>()),
  wikiClient: () => api,
}));
vi.mock('@tuturuuu/ui/wiki/wiki-markdown', () => ({
  wikiPageHrefFactory: () => () => '#',
  WikiMarkdown: (props: {
    markdown: string;
    variant?: string;
    internalPrefixes: string[];
  }) => (
    <div
      data-prefixes={props.internalPrefixes.join(' ')}
      data-testid="comment-body"
      data-variant={props.variant}
    >
      {props.markdown}
    </div>
  ),
}));

const now = Date.parse('2026-11-29T12:00:00Z');
const comment = (
  id: string,
  name: string | null,
  is_self: boolean,
  extra: Partial<WikiComment> = {}
): WikiComment => ({
  id,
  author: { name, is_self },
  body_md: `Body ${id}`,
  created_at: '2026-11-29T10:00:00Z',
  updated_at: '2026-11-29T10:00:00Z',
  resolved_at: null,
  ...extra,
});

function renderComments(
  initialComments: WikiComment[],
  access = { canEdit: false, canManage: false }
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <WikiPageComments
          {...access}
          initialComments={initialComments}
          now={now}
          target={{
            wsId: 'ws',
            spaceSlug: 'guide',
            path: 'overview',
            wikiBase: '/wiki/en/ws',
            assetPrefix: '/api/v1/workspaces/ws/wiki/spaces/guide/assets',
          }}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('WikiPageComments', () => {
  it('renders the thread with names, relative times and compact bodies', () => {
    renderComments([
      comment('a', 'Ada', false),
      comment('b', null, false, { resolved_at: '2026-11-29T11:00:00Z' }),
    ]);
    expect(screen.getByText('Ada')).toBeTruthy();
    expect(screen.getByText('Unknown member')).toBeTruthy();
    expect(screen.getAllByText('2 hours ago')).toHaveLength(2);
    expect(screen.getByText('Resolved')).toBeTruthy();
    const bodies = screen.getAllByTestId('comment-body');
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body.getAttribute('data-variant')).toBe('compact');
      expect(body.dataset.prefixes).toContain('/wiki/spaces/guide/assets/');
    }
    // A reader-only member sees no actions on other people's comments.
    expect(screen.queryByLabelText('Comment actions')).toBeNull();
  });

  it('posts a trimmed comment and appends it to the thread', async () => {
    api.addComment.mockResolvedValue({
      comment: comment('new', 'Me', true, { body_md: 'Hello' }),
    });
    renderComments([]);
    expect(screen.getByText('No comments yet')).toBeTruthy();
    const input = screen.getByPlaceholderText('Write a comment in Markdown');
    expect(input.getAttribute('maxlength')).toBe('10000');
    const submit = screen.getByRole('button', { name: 'Comment' });
    expect(submit.hasAttribute('disabled')).toBe(true);
    fireEvent.change(input, { target: { value: '  Hello  ' } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(screen.getByTestId('comment-body').textContent).toBe('Hello')
    );
    expect(api.addComment).toHaveBeenCalledWith('guide', 'overview', 'Hello');
    expect((input as HTMLTextAreaElement).value).toBe('');
  });

  it('lets an author resolve and delete their own comment', async () => {
    api.setCommentResolved.mockResolvedValue({
      comment: comment('a', 'Me', true, {
        resolved_at: '2026-11-29T12:00:00Z',
      }),
    });
    api.deleteComment.mockResolvedValue(undefined);
    renderComments([comment('a', 'Me', true)]);
    const openMenu = () =>
      fireEvent.keyDown(screen.getByLabelText('Comment actions'), {
        key: 'Enter',
      });

    openMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Resolve' }));
    await screen.findByText('Resolved');
    const menu = screen.queryByRole('menu');
    if (menu) fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(api.setCommentResolved).toHaveBeenCalledWith(
      'guide',
      'overview',
      'a',
      true
    );

    openMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(
      Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'Delete'
      )!
    );
    await screen.findByText('No comments yet');
    expect(api.deleteComment).toHaveBeenCalledWith('guide', 'overview', 'a');
  });
});
