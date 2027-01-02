/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MessageContent } from '@tuturuuu/users-core/lib/message-content';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeworkEditor } from './homework-editor';
import { PostContent } from './post-content';

const api = vi.hoisted(() => ({
  files: vi.fn(),
  finish: vi.fn(),
  refresh: vi.fn(),
  start: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/posts', () => ({
  updateUserGroupPost: api.update,
}));
vi.mock('../../../../parent-portal/message-media-api', () => ({
  finishMessageUpload: api.finish,
  listMessageFiles: api.files,
  startMessageUpload: api.start,
}));
vi.mock('../../../../parent-portal/message-file', () => ({
  kindOf: () => 'image',
  MessageFileError: class extends Error {},
  prepareFile: async (file: File) => ({
    file,
    kind: 'image',
    width: 4,
    height: 3,
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: api.refresh }),
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join()}` : key,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

// Synthetic identifiers only.
const wsId = '11111111-1111-4111-8111-111111111111';
const groupId = '22222222-2222-4222-8222-222222222222';
const postId = '33333333-3333-4333-8333-333333333333';
const mediaId = '66666666-6666-4666-8666-666666666666';
const itemId = '55555555-5555-4555-8555-555555555551';
const heading: MessageContent = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Colours' }],
    },
  ],
};
const post = {
  title: 'Lesson 1',
  body: { text: 'Colours', content: null as MessageContent | null },
  notes: 'Bring pens',
};
const show = (element: ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      {element}
    </QueryClientProvider>
  );
const showPost = (change: { canUpdate?: boolean; canApprove?: boolean } = {}) =>
  show(
    <PostContent
      canApprove
      canUpdate
      groupId={groupId}
      post={post}
      postId={postId}
      wsId={wsId}
      {...change}
    />
  );
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const saved = () => api.update.mock.lastCall?.[3];

describe('the words of a class post on its own page', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    api.update.mockResolvedValue({ message: 'success' });
    api.files.mockResolvedValue({ media: [] });
    URL.createObjectURL = () => 'blob:picture';
    URL.revokeObjectURL = () => undefined;
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
  });

  it('edits in place and saves only what changed', async () => {
    showPost();
    expect(screen.getByRole('heading', { name: 'Lesson 1' })).toBeTruthy();
    press('ws-user-groups.edit_post');
    fireEvent.change(
      screen.getByLabelText('post-email-data-table.post_title'),
      { target: { value: 'Lesson 2' } }
    );
    press('common.save');
    await waitFor(() => expect(api.refresh).toHaveBeenCalledOnce());
    expect(api.update).toHaveBeenCalledWith(wsId, groupId, postId, {
      title: 'Lesson 2',
    });
    // Back to reading, on the same page.
    expect(
      await screen.findByRole('button', { name: 'ws-user-groups.edit_post' })
    ).toBeTruthy();
  });

  it('saves the formatted text with its plain text', async () => {
    showPost();
    press('ws-user-groups.edit_post');
    await screen.findByRole('textbox', {
      name: 'post-email-data-table.post_content',
    });
    press('messages.format.heading');
    press('common.save');
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(saved()).toEqual({
      content: 'Colours',
      formatted_content: heading,
    });
  });

  it('waits for a picture before it can be saved', async () => {
    let finish = () => {};
    api.start.mockResolvedValue({ id: mediaId });
    api.finish.mockReturnValue(
      new Promise<void>((done) => {
        finish = done;
      })
    );
    showPost();
    press('ws-user-groups.edit_post');
    await screen.findByRole('textbox', {
      name: 'post-email-data-table.post_content',
    });
    const save = () =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'common.save' });
    await act(async () => {
      fireEvent.change(screen.getByTestId('message-file'), {
        target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
      });
    });
    await waitFor(() => expect(save().disabled).toBe(true));
    expect(api.start.mock.calls[0]?.slice(0, 2)).toEqual([wsId, 'post-media']);
    await act(async () => finish());
    await waitFor(() => expect(save().disabled).toBe(false));
    fireEvent.click(save());
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(JSON.stringify(saved().formatted_content)).toContain(mediaId);
  });

  it('keeps what was written when saving fails, and drops it on cancel', async () => {
    api.update.mockRejectedValue(new Error('offline'));
    showPost({ canApprove: false });
    press('ws-user-groups.edit_post');
    expect(
      screen.getByText('ws_post_details.post_approval_warning')
    ).toBeTruthy();
    const title = () =>
      screen.getByLabelText<HTMLInputElement>(
        'post-email-data-table.post_title'
      );
    fireEvent.change(title(), { target: { value: 'Lesson 2' } });
    press('common.save');
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    await waitFor(() => expect(title().matches(':disabled')).toBe(false));
    expect(title().value).toBe('Lesson 2');
    press('common.cancel');
    expect(screen.getByRole('heading', { name: 'Lesson 1' })).toBeTruthy();
  });

  it('offers no editing to staff who may only read', () => {
    showPost({ canUpdate: false });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Bring pens')).toBeTruthy();
  });

  it('formats the note and each question of the homework', async () => {
    show(
      <HomeworkEditor
        canUpdate
        details={{ note: { text: 'Colours', content: heading }, items: {} }}
        groupId={groupId}
        items={[
          {
            id: itemId,
            title: 'Page 3',
            description: 'Colours',
            max_score: 10,
          },
        ]}
        postId={postId}
        wsId={wsId}
      />
    );
    expect(screen.getByRole('heading', { name: 'Colours' })).toBeTruthy();
    press('edit');
    await screen.findByRole('textbox', { name: 'description:1' });
    const [, ofQuestion] = screen.getAllByRole('button', {
      name: 'messages.format.heading',
    });
    fireEvent.click(ofQuestion!);
    press('save');
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(saved()).toEqual({
      homework_content: [
        { id: itemId, title: 'Page 3', description: 'Colours', max_score: 10 },
      ],
      homework_details: {
        note: { text: 'Colours', content: heading },
        items: { [itemId]: heading },
      },
    });
  });
});
