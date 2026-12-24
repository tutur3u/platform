/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { UserGroupPost } from '@tuturuuu/types/db';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { GroupPostRecipientRow } from '@tuturuuu/users-core/lib/group-post-recipient-types';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserCard from './card';
import { CheckAll } from './check-all';
import { HomeworkEditor } from './homework-editor';

const api = vi.hoisted(() => ({
  clear: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updatePost: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/posts', () => ({
  clearUserGroupPostChecks: api.clear,
  createUserGroupPostCheck: api.create,
  updateUserGroupPost: api.updatePost,
  updateUserGroupPostChecks: api.update,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join()}` : key,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
// The shared checkbox measures itself, which jsdom cannot do.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);
vi.mock('@tuturuuu/users-ui/components/post-approval-actions', () => ({
  PostApprovalActions: () => null,
}));

// Synthetic identifiers only.
const wsId = '11111111-1111-4111-8111-111111111111';
const groupId = '22222222-2222-4222-8222-222222222222';
const postId = '33333333-3333-4333-8333-333333333333';
const userId = '44444444-4444-4444-8444-444444444444';
const workbook = {
  id: '55555555-5555-4555-8555-555555555551',
  title: 'Workbook page 12',
  description: null,
  max_score: 10,
};
const reading = {
  id: '55555555-5555-4555-8555-555555555552',
  title: 'Read aloud',
  description: 'Ten minutes a day',
  max_score: null,
};

const show = (element: ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      {element}
    </QueryClientProvider>
  );

const showCard = (change: Partial<GroupPostRecipientRow> = {}) =>
  show(
    <UserCard
      canUpdateUserGroupsPosts
      homework={[workbook, reading]}
      post={{ group_id: groupId, id: postId } as UserGroupPost}
      recipient={
        {
          approval_status: null,
          can_remove_approval: true,
          has_check: false,
          is_completed: null,
          recipient: 'Synthetic student',
          review_stage: 'missing_check',
          user_id: userId,
          ...change,
        } as GroupPostRecipientRow
      }
      wsId={wsId}
    />
  );

/** The form of a field; the card's Save button sits outside its form. */
const submit = (field: HTMLElement) => {
  const form = field.closest('form');
  if (!form) throw new Error('no form');
  fireEvent.submit(form);
};

describe('class post homework', () => {
  afterEach(cleanup);
  beforeEach(() => {
    for (const mock of Object.values(api)) {
      mock.mockReset().mockResolvedValue({ message: 'ok' });
    }
  });

  it('lists items for the class, with a highest mark only where given', async () => {
    show(
      <HomeworkEditor
        canUpdate
        groupId={groupId}
        items={[]}
        postId={postId}
        wsId={wsId}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    fireEvent.click(screen.getByRole('button', { name: 'add_item' }));
    fireEvent.change(screen.getByLabelText('item:1'), {
      target: { value: ' Workbook page 12 ' },
    });
    const maximum = screen.getAllByLabelText('max_score')[0];
    if (!maximum) throw new Error('no maximum');
    fireEvent.change(maximum, { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('item:2'), {
      target: { value: 'Read aloud' },
    });
    submit(maximum);
    await waitFor(() => expect(api.updatePost).toHaveBeenCalledOnce());
    expect(api.updatePost).toHaveBeenCalledWith(wsId, groupId, postId, {
      homework_content: [
        expect.objectContaining({ title: 'Workbook page 12', max_score: 10 }),
        expect.objectContaining({
          title: 'Read aloud',
          description: null,
          max_score: null,
        }),
      ],
    });
  });

  it('shows the list without controls to staff who cannot edit', () => {
    show(
      <HomeworkEditor
        canUpdate={false}
        groupId={groupId}
        items={[workbook, reading]}
        postId={postId}
        wsId={wsId}
      />
    );
    expect(screen.getByText('marked_out_of:10')).toBeTruthy();
    expect(screen.getByText('not_marked')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it("saves each item's tick and mark for one student", async () => {
    showCard();
    // Only the marked item asks for a mark.
    expect(screen.getAllByRole('spinbutton')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Workbook page 12'));
    fireEvent.change(screen.getByRole('spinbutton'), {
      target: { value: '8.5' },
    });
    submit(screen.getByRole('spinbutton'));
    await waitFor(() => expect(api.create).toHaveBeenCalledOnce());
    expect(api.create.mock.calls[0]?.[2]).toMatchObject({
      user_id: userId,
      homework_results: {
        [workbook.id]: { completed: true, score: 8.5 },
        [reading.id]: { completed: false, score: null },
      },
    });
  });

  it('marks every item done for the class and keeps the marks given', async () => {
    show(
      <CheckAll
        canUpdateUserGroupsPosts
        completed={false}
        groupId={groupId}
        homework={[workbook, reading]}
        postId={postId}
        results={{
          [userId]: { [workbook.id]: { completed: false, score: 7 } },
        }}
        users={[{ id: userId } as WorkspaceUser]}
        wsId={wsId}
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'ws_post_details.check_all' })
    );
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(api.update.mock.calls[0]?.[3]).toEqual([
      {
        user_id: userId,
        is_completed: true,
        homework_results: {
          [workbook.id]: { completed: true, score: 7 },
          [reading.id]: { completed: true, score: null },
        },
      },
    ]);
  });
});
