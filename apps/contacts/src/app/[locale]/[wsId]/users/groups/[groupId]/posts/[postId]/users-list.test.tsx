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
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../../messages/en.json';
import { UsersList } from './users-list';

const api = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/education-extras', () => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('../../../../../reports/parent-app-api', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../../reports/parent-app-api')
  >()),
  readAppTargets: api.read,
  sendToApp: api.send,
}));
vi.mock('./card', () => ({
  default: ({
    parentApp,
    recipient,
  }: {
    parentApp: ReactNode;
    recipient: GroupPostRecipientRow;
  }) => <section aria-label={recipient.recipient ?? ''}>{parentApp}</section>,
}));

const digest = 'a'.repeat(64);
type Item = { kind: string; id: string; contactId: string };
const reasons: Record<string, string | null> = {
  sam: null,
  mia: null,
  kim: 'not_ticked',
};
const show = (canSendToApp = true) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <UsersList
          canSendToApp={canSendToApp}
          canUpdateUserGroupsPosts
          homework={[]}
          post={{ id: 'post', title: 'Unit 4' } as UserGroupPost}
          recipients={Object.keys(reasons).map(
            (name) =>
              ({ user_id: name, recipient: name }) as GroupPostRecipientRow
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
});
