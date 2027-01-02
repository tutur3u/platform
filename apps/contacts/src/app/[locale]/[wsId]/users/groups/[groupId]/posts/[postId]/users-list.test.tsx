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
import type { UserGroupPost } from '@tuturuuu/types/db';
import type { GroupPostRecipientRow } from '@tuturuuu/users-core/lib/group-post-recipient-types';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../../messages/en.json';
import { UsersList } from './users-list';

const api = vi.hoisted(() => ({
  read: vi.fn(),
  send: vi.fn(),
  start: vi.fn(),
}));
vi.mock('@/lib/education-extras', () => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('../../../../../reports/parent-app-api', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../../reports/parent-app-api')
  >()),
  readAppTargets: api.read,
  sendToApp: api.send,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/internal-api/posts', () => ({
  updateUserGroupPostChecks: api.start,
}));
vi.mock('./card', () => ({
  default: ({
    handedIn,
    parentApp,
    recipient,
  }: {
    handedIn: ReactNode;
    parentApp: ReactNode;
    recipient: GroupPostRecipientRow;
  }) => (
    <section aria-label={recipient.recipient ?? ''}>
      {handedIn}
      {parentApp}
    </section>
  ),
}));

const digest = 'a'.repeat(64);
type Item = { kind: string; id: string; contactId: string };
const reasons: Record<string, string | null> = {
  sam: null,
  mia: null,
  kim: 'not_ticked',
};
const show = (
  canSendToApp = true,
  handIn: Partial<ComponentProps<typeof UsersList>> = {}
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <UsersList
          canSendToApp={canSendToApp}
          canUpdateUserGroupsPosts
          homework={[]}
          {...handIn}
          post={{ id: 'post', title: 'Unit 4' } as UserGroupPost}
          recipients={Object.keys(reasons).map(
            (name) =>
              ({
                user_id: name,
                recipient: name,
                has_check: name !== 'kim',
              }) as GroupPostRecipientRow
          )}
          wsId="ws"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
const card = (name: string) => within(screen.getByRole('region', { name }));
const sent = () =>
  api.send.mock.calls.map(([, items]) =>
    (items as Item[]).map(({ contactId, id, kind }) =>
      [kind, id, contactId].join('/')
    )
  );

beforeEach(() => {
  api.read.mockReset().mockImplementation(async (_ws: string, items: Item[]) =>
    items.map((item) => {
      const reason = reasons[item.contactId];
      const family = {
        verificationId: item.contactId,
        parentName: null,
        state: 'new',
      };
      return {
        ...item,
        childName: null,
        digest: reason ? null : digest,
        reason,
        families: reason ? [] : [family],
      };
    })
  );
  api.send
    .mockReset()
    .mockImplementation(async (_ws: string, items: Item[]) =>
      items.map((item) => ({ ...item, sent: 1, error: null }))
    );
});
afterEach(cleanup);

describe('sending class post results to the parent app', () => {
  it('sends one student, after asking', async () => {
    show();
    await screen.findByText('Homework not marked');
    fireEvent.click(
      card('sam').getByRole('button', { name: 'Send to parent app' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Send 1 report' })
    );
    await waitFor(() => expect(sent()).toEqual([['daily/post/sam']]));
  });

  it('sends everyone a parent can receive, and says why the others stay', async () => {
    show();
    expect(await card('kim').findByText('Homework not marked')).toBeTruthy();
    expect(card('kim').queryByRole('button')).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Send to parent app (2)' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Send 2 reports' })
    );
    await waitFor(() =>
      expect(sent()).toEqual([['daily/post/sam', 'daily/post/mia']])
    );
  });

  it('offers nothing to staff who may not send', () => {
    show(false);
    expect(screen.queryByRole('button')).toBeNull();
    expect(api.read).not.toHaveBeenCalled();
  });

  it('says who handed the homework in, and gives it to the others', async () => {
    api.start.mockReset().mockResolvedValue({ message: 'ok' });
    const item = '55555555-5555-4555-8555-555555555551';
    show(false, {
      homeworkDetails: {
        deadline: '2026-12-28T13:00:00Z',
        hand_in: { [item]: { text: { required: true } } },
      },
      handedIn: {
        items: [item],
        returns: {},
        times: { sam: '2026-12-28T12:00:00Z', mia: '2026-12-28T13:00:01Z' },
        timeZone: 'Asia/Ho_Chi_Minh',
      },
    });
    expect(card('sam').getByText(/Handed in 12\/28\/26, 7:00/)).toBeTruthy();
    expect(card('sam').queryByText('Late')).toBeNull();
    expect(card('mia').getByText('Late')).toBeTruthy();
    expect(card('kim').getByText('Not handed in')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Start reports for 1 student' })
    );
    await waitFor(() => expect(api.start).toHaveBeenCalledOnce());
    expect(api.start.mock.calls[0]?.[3]).toEqual([
      { homework_results: {}, is_completed: false, user_id: 'kim' },
    ]);
  });
});
