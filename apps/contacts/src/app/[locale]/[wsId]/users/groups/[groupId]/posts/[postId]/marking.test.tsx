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
  within,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { HandedInAttempt } from '@tuturuuu/internal-api/posts';
import type { UserGroupPost } from '@tuturuuu/types/db';
import type { GroupPostRecipientRow } from '@tuturuuu/users-core/lib/group-post-recipient-types';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../../messages/en.json';
import type { HandedIn } from './data';
import { itemsToTick } from './homework-results';
import { UsersList } from './users-list';

const api = vi.hoisted(() => ({
  read: vi.fn(),
  give: vi.fn(),
  update: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock('@/lib/education-extras', () => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('@tuturuuu/internal-api/posts', () => ({
  getHandedInHomework: api.read,
  returnHomework: api.give,
  updateUserGroupPostChecks: api.update,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: api.toast }));
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const photo = '55555555-5555-4555-8555-555555555551';
const text = '55555555-5555-4555-8555-555555555552';
const inClass = '55555555-5555-4555-8555-555555555553';
const item = (id: string, title: string, max_score: number | null = null) => ({
  id,
  title,
  description: null,
  max_score,
});
const items = [
  item(inClass, 'Read aloud'),
  item(photo, 'Draw', 10),
  item(text, 'Write'),
];
const handIn = {
  [photo]: { image: { min: 1, max: 3 } },
  [text]: { text: { required: true as const } },
};
const firstTime = '2026-12-28T12:00:00+00:00';
const secondTime = '2026-12-30T12:00:00+00:00';
const attempt = (changes: Partial<HandedInAttempt> = {}): HandedInAttempt => ({
  submittedAt: firstTime,
  answers: {
    [photo]: {
      text: '',
      files: [
        { id: 'a', kind: 'image', seconds: null, url: 'https://files.test/a' },
        { id: 'b', kind: 'image', seconds: null, url: null },
      ],
    },
    [text]: {
      text: 'I like pho',
      files: [
        { id: 'c', kind: 'audio', seconds: 65, url: 'https://files.test/c' },
      ],
    },
  },
  review: null,
  returnedAt: null,
  ...changes,
});
const review = {
  [photo]: { passed: true, score: 9, comment: 'Lovely' },
  [text]: { passed: false, score: null, comment: 'Add a verb' },
};

const show = (
  handedIn: Partial<HandedIn> = {},
  canUpdateUserGroupsPosts = true
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <UsersList
          canUpdateUserGroupsPosts={canUpdateUserGroupsPosts}
          handedIn={{
            items: [photo, text],
            returns: {},
            times: { sam: firstTime },
            timeZone: 'Asia/Ho_Chi_Minh',
            ...handedIn,
          }}
          homework={items}
          homeworkDetails={{ deadline: undefined, hand_in: handIn }}
          post={
            { id: 'post', group_id: 'group', title: 'Unit 4' } as UserGroupPost
          }
          recipients={[
            {
              user_id: 'sam',
              recipient: 'Sam',
              has_check: true,
              review_stage: 'missing_check',
            } as GroupPostRecipientRow,
          ]}
          wsId="ws"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
const open = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  const dialog = within(await screen.findByRole('dialog'));
  await dialog.findByText('Question 2. Draw');
  return dialog;
};
type Dialog = Awaited<ReturnType<typeof open>>;
const choose = (dialog: Dialog, number: number, name: string) =>
  fireEvent.click(
    within(
      dialog.getByRole('radiogroup', { name: `Result of question ${number}` })
    ).getByRole('radio', { name })
  );
const fill = (dialog: Dialog, label: string, value: string) =>
  fireEvent.change(dialog.getByLabelText(label), { target: { value } });
const give = (dialog: Dialog, name = 'Return work') =>
  dialog.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  api.read.mockReset().mockResolvedValue({ attempts: [attempt()] });
  api.give.mockReset().mockResolvedValue({ returnedAt: secondTime, told: 1 });
});
afterEach(cleanup);

describe('marking homework', () => {
  it('shows the work and returns a mark for every question', async () => {
    show();
    expect(screen.getByText('To mark')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Draw' })).toBeNull();
    expect(api.read).not.toHaveBeenCalled();
    const dialog = await open('Mark');
    expect(
      dialog.getByAltText('Open photo 1 of question 2').getAttribute('src')
    ).toBe('https://files.test/a');
    expect(
      dialog.getByText('This file cannot be opened right now.')
    ).toBeTruthy();
    expect(dialog.getByText('I like pho')).toBeTruthy();
    expect(dialog.getByText('Recording').textContent).toBe('Recording1:05');
    expect(
      dialog.getByLabelText('Recording 1 of question 3').getAttribute('src')
    ).toBe('https://files.test/c');
    expect(dialog.queryByText(/Read aloud/)).toBeNull();

    expect(dialog.getByText('No result chosen: question 2, 3.')).toBeTruthy();
    expect(give(dialog).disabled).toBe(true);
    choose(dialog, 2, 'Passed');
    choose(dialog, 3, 'Do again');
    fill(dialog, 'Score of question 2', '11');
    expect(
      dialog.getByText('The score must be from 0 to the highest: question 2.')
    ).toBeTruthy();
    expect(give(dialog).disabled).toBe(true);
    fill(dialog, 'Score of question 2', '9');
    fill(dialog, 'Comment on question 2', 'Lovely');
    fill(dialog, 'Comment on question 3', ' Add a verb ');
    fireEvent.click(give(dialog));
    await waitFor(() => expect(api.toast.success).toHaveBeenCalledOnce());
    expect(api.give).toHaveBeenCalledWith('ws', 'group', 'post', 'sam', {
      submittedAt: firstTime,
      review,
    });
  });

  it('keeps typed marks while the dialog is closed', async () => {
    show();
    let dialog = await open('Mark');
    fill(dialog, 'Comment on question 3', 'Draft');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    dialog = await open('Mark');
    expect(
      (dialog.getByLabelText('Comment on question 3') as HTMLTextAreaElement)
        .value
    ).toBe('Draft');
  });

  it('marks only what was done again, beside the last comment', async () => {
    api.read.mockResolvedValue({
      attempts: [
        attempt({ submittedAt: secondTime }),
        attempt({ review, returnedAt: '2026-12-29T12:00:00+00:00' }),
      ],
    });
    show({
      times: { sam: secondTime },
      returns: { sam: { at: '2026-12-29T12:00:00+00:00', review } },
    });
    expect(screen.getByText(/^Handed in again/)).toBeTruthy();
    const dialog = await open('Mark');
    expect(dialog.getByText('Last comment: Add a verb')).toBeTruthy();
    expect(dialog.getByText('No result chosen: question 3.')).toBeTruthy();
    choose(dialog, 3, 'Passed');
    fireEvent.click(give(dialog));
    await waitFor(() => expect(api.give).toHaveBeenCalledOnce());
    expect(api.give.mock.calls[0]?.[4]).toEqual({
      submittedAt: secondTime,
      review: {
        [photo]: review[photo],
        [text]: { passed: true, score: null, comment: null },
      },
    });
  });

  it('shows returned marks and lets staff correct them', async () => {
    api.read.mockResolvedValue({
      attempts: [attempt({ review, returnedAt: secondTime })],
    });
    api.give.mockResolvedValue({ returnedAt: secondTime, told: 0 });
    show({ returns: { sam: { at: secondTime, review } } });
    expect(screen.getByText(/^Returned/)).toBeTruthy();
    expect(screen.getByText('9 / 10')).toBeTruthy();
    const dialog = await open('View work');
    choose(dialog, 3, 'Passed');
    fireEvent.click(give(dialog, 'Update marks'));
    await waitFor(() => expect(api.toast.warning).toHaveBeenCalledOnce());
  });

  it('reads the work again when it changed meanwhile', async () => {
    api.give.mockRejectedValue(new InternalApiError('refused', 409, 'changed'));
    show();
    const dialog = await open('Mark');
    choose(dialog, 2, 'Passed');
    choose(dialog, 3, 'Passed');
    fireEvent.click(give(dialog));
    await waitFor(() => expect(api.read).toHaveBeenCalledTimes(2));
    expect(api.toast.error).toHaveBeenCalledWith(
      'The work or the homework has just changed. Look at it again before you return it.'
    );
  });

  it('only shows the work to staff who may not mark', async () => {
    show({}, false);
    const dialog = await open('View work');
    expect(dialog.queryByRole('radiogroup')).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Return work' })).toBeNull();
  });

  it('leaves handed in questions out of the tick list', () => {
    const ids = (saved: Parameters<typeof itemsToTick>[1], isHandedIn = true) =>
      itemsToTick(items, saved, handIn, isHandedIn).map(({ id }) => id);
    expect(ids({})).toEqual([inClass]);
    expect(ids({ [text]: { completed: true, score: null } })).toEqual([
      inClass,
      text,
    ]);
    expect(ids({}, false)).toEqual([inClass, photo, text]);
  });
});
