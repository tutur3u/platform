import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { DuplicateUser } from '@tuturuuu/types/primitives';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import { DuplicateUsersDialog } from './duplicate-users-dialog';

const { bulkMerge, detect, merge, toast } = vi.hoisted(() => ({
  bulkMerge: vi.fn(),
  detect: vi.fn(),
  merge: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock('./duplicate-users-api', () => ({
  bulkMergeWorkspaceUsers: bulkMerge,
  detectWorkspaceDuplicateUsers: detect,
  mergeWorkspaceUsers: merge,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));

const person = (id: string, over: Partial<DuplicateUser> = {}) => ({
  id,
  fullName: `Person ${id}`,
  email: null,
  phone: `phone-${id}`,
  isLinked: false,
  linkedPlatformUserId: null,
  createdAt: '2026-01-01T00:00:00Z',
  ...over,
});
const linked = (id: string) =>
  person(id, { isLinked: true, linkedPlatformUserId: `account-${id}` });
const group = (clusterId: number, users: DuplicateUser[]) => ({
  clusterId,
  matchReason: 'phone' as const,
  users,
  suggestedTargetId: users[0]!.id,
});
const answer = (body: unknown) => ({ ok: true, json: async () => body });

async function open(
  clusters: ReturnType<typeof group>[],
  { canMergeAll = false, locale = 'en' } = {}
) {
  detect.mockResolvedValue(answer({ clusters, totalDuplicates: 0 }));
  const text = (locale === 'vi' ? viMessages : en)['ws-users'];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'vi' ? viMessages : en}
      >
        <DuplicateUsersDialog wsId="ws" canMergeAll={canMergeAll} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: text.duplicates }));
  fireEvent.click(screen.getByRole('button', { name: text.detect_duplicates }));
  await screen.findByRole('button', { name: text.merge_users });
}
const ask = (name = 'Merge Users') => {
  fireEvent.click(screen.getByRole('button', { name }));
  return screen.getByRole('alertdialog');
};
const agree = (name = 'Merge Users') =>
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name })
  );

beforeEach(() => {
  vi.clearAllMocks();
  merge.mockResolvedValue(answer({ success: true, collisionTables: [] }));
});

describe('merging one person', () => {
  it('names the one person and keeps the rest of the group', async () => {
    await open([group(1, [linked('A'), person('B'), person('C')])]);

    const question = ask();
    expect(question).toHaveTextContent(
      'You are about to merge "Person B" into "Person A"'
    );
    expect(question).toHaveTextContent('This action cannot be undone');
    expect(question).toHaveTextContent('are the same person');
    agree();

    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    expect(merge).toHaveBeenCalledOnce();
    expect(merge.mock.calls[0]?.[1]).toMatchObject({
      sourceId: 'B',
      targetId: 'A',
    });
    expect(toast.success.mock.calls[0]?.[1]).toEqual({
      description: '1 other person in this group was not merged.',
    });
    expect(await screen.findByText('Person C')).toBeVisible();
    expect(screen.queryByText('Person B')).toBeNull();
  });

  it('merges the person that was chosen', async () => {
    await open([group(1, [linked('A'), person('B'), person('C')])]);

    const question = ask();
    fireEvent.click(within(question).getByRole('radio', { name: /Person C/ }));
    expect(question).toHaveTextContent('merge "Person C" into "Person A"');
    agree();

    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0]?.[1]).toMatchObject({ sourceId: 'C' });
    expect(await screen.findByText('Person B')).toBeVisible();
  });

  it('keeps the group in view when the linked person was merged', async () => {
    await open([group(1, [linked('A'), person('B'), person('C')])]);
    fireEvent.click(screen.getByRole('radio', { name: /Person B/ }));
    ask();
    agree();

    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0]?.[1]).toMatchObject({
      sourceId: 'A',
      targetId: 'B',
    });
    expect(await screen.findByText('Person C')).toBeVisible();
  });

  it('refuses two people with different accounts, but not the third', async () => {
    await open([group(1, [linked('A'), linked('B'), person('C')])]);
    const question = ask();
    const button = within(question).getByRole('button', {
      name: 'Merge Users',
    });
    expect(button).toBeDisabled();
    fireEvent.click(within(question).getByRole('radio', { name: /Person C/ }));
    expect(button).toBeEnabled();
  });

  it('tells two people with the same name apart', async () => {
    const same = { fullName: 'An', phone: '0900000123' };
    const kept = person('A', {
      ...same,
      createdAt: '2025-08-20T12:00:00Z',
      email: 'an@example.invalid',
      isLinked: true,
      linkedPlatformUserId: 'account-A',
    });
    const removed = person('B', { ...same, createdAt: '2026-03-05T12:00:00Z' });
    await open([group(1, [kept, removed])]);

    const question = within(ask());
    const stays = question.getByRole('group', { name: 'Stays' });
    expect(stays).toHaveTextContent('an@example.invalid · 0900000123');
    expect(stays).toHaveTextContent('Aug 20, 2025');
    expect(stays).toHaveTextContent('Linked');
    const deleted = question.getByRole('group', { name: 'Will be deleted' });
    expect(deleted).toHaveTextContent('An0900000123');
    expect(deleted).toHaveTextContent('Mar 5, 2026');
    expect(deleted).toHaveTextContent('Virtual');
    agree();
    await waitFor(() => expect(merge).toHaveBeenCalledOnce());
    expect(merge.mock.calls[0]?.[1]).toMatchObject({
      sourceId: 'B',
      targetId: 'A',
    });
  });

  it('warns before the merge', async () => {
    await open([group(1, [linked('A'), person('B')])]);
    expect(ask()).toHaveTextContent(
      'Compare the marks and attendance of both first.'
    );
  });

  it('merges once after a double click and stays open until the end', async () => {
    let finish = (_: unknown) => {};
    merge.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await open([group(1, [linked('A'), person('B')])]);
    const button = within(ask()).getByRole('button', { name: 'Merge Users' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(merge).toHaveBeenCalledOnce();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeVisible();

    finish(answer({ success: true, collisionTables: [] }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    expect(toast.error).not.toHaveBeenCalled();
    expect(merge).toHaveBeenCalledOnce();
  });

  it('closes a group of two after its merge', async () => {
    await open([group(1, [linked('A'), person('B')])]);
    expect(within(ask()).queryByRole('radio')).toBeNull();
    agree();

    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    expect(toast.success.mock.calls[0]?.[1]?.description).toBeUndefined();
    await screen.findByRole('button', { name: 'Detect Duplicates' });
  });

  it('warns when the person to merge has referred others', async () => {
    const referrer = person('B', { referralCount: 2 });
    await open([group(1, [linked('A'), referrer, person('C')])]);
    const question = ask();
    expect(question).toHaveTextContent(
      '"Person B", has referred 2 other people'
    );
    fireEvent.click(within(question).getByRole('radio', { name: /Person C/ }));
    expect(question).not.toHaveTextContent('has referred');
  });

  it('does not warn about referrals of the person who stays', async () => {
    const keeper = person('A', { isLinked: true, referralCount: 2 });
    await open([group(1, [keeper, person('B')])]);
    expect(ask()).not.toHaveTextContent('has referred');
  });

  it('asks in Vietnamese', async () => {
    await open([group(1, [linked('A'), person('B')])], { locale: 'vi' });
    const question = ask('Hợp nhất người dùng');
    expect(question).toHaveTextContent('không thể hoàn tác');
    expect(question).toHaveTextContent('đúng là cùng một người');
  });
});

describe('merge all', () => {
  const groups = () => [
    group(1, [linked('A'), person('B')]),
    group(2, [linked('C'), person('D'), person('E')]),
    group(3, [linked('F'), person('G')]),
  ];

  it('is not offered by default', async () => {
    await open(groups());
    expect(screen.queryByRole('button', { name: 'Merge All' })).toBeNull();
  });

  it('shows the names, leaves out larger groups and lists removed records', async () => {
    const collisionDetails = [
      { table: 'some_table', deleted_count: 2, pk_column: 'id' },
    ];
    bulkMerge.mockResolvedValue(
      answer({
        successCount: 2,
        failCount: 0,
        results: [{ collisionDetails }, { collisionDetails }],
      })
    );
    await open(groups(), { canMergeAll: true });

    const question = ask('Merge All');
    expect(question).toHaveTextContent("can't be undone");
    expect(question).toHaveTextContent('“Person B” is merged into “Person A”');
    expect(question).toHaveTextContent('“Person G” is merged into “Person F”');
    expect(question).not.toHaveTextContent('Person D');
    expect(question).toHaveTextContent('1 group is left out');
    expect(bulkMerge).not.toHaveBeenCalled();
    agree('Merge All');

    await waitFor(() => expect(bulkMerge).toHaveBeenCalledOnce());
    expect(bulkMerge.mock.calls[0]?.[1]).toEqual([
      { sourceId: 'B', targetId: 'A' },
      { sourceId: 'G', targetId: 'F' },
    ]);
    expect(await screen.findByText('some_table')).toBeVisible();
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      '4 record(s) removed'
    );
  });

  it('has nothing to do without a group of two', async () => {
    await open([group(2, [linked('C'), person('D'), person('E')])], {
      canMergeAll: true,
    });
    expect(
      within(ask('Merge All')).getByRole('button', { name: 'Merge All' })
    ).toBeDisabled();
  });
});
