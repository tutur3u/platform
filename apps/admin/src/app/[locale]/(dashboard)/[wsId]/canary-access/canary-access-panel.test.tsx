/** @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import vi_ from '../../../../../../messages/vi.json';
import { CanaryAccessPanel } from './canary-access-panel';
import { dayLimits } from './change';

const person = (name: string, state: string, more = {}) => ({
  id: `00000000-0000-4000-8000-0000000000${name.length}0`,
  email: `${name}@example.test`,
  state,
  invitedAt: '2027-01-01T00:00:00+00:00',
  acceptedAt: null,
  openUntil: '2027-01-31T09:00:00+00:00',
  endsAt: '2027-03-01T00:00:00+00:00',
  endedAt: null,
  ...more,
});
const token = { requestId: expect.any(String), revision: 7 };
const empty = { revision: 7, items: [], more: false, blocks: [] };
const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const gets: string[] = [];
const posts: Record<string, string>[] = [];
let list: (url: URL) => Response | Promise<Response>;
let post: () => Response | Promise<Response>;

beforeEach(() => {
  gets.length = 0;
  posts.length = 0;
  list = () => answer(200, empty);
  post = () => answer(200, { ok: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'https://admin.example.test');
      if (init?.method !== 'POST') {
        gets.push(url.search);
        return list(url);
      }
      posts.push(JSON.parse(String(init.body)));
      return post();
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (locale: 'en' | 'vi' = 'en') =>
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vi_}
      timeZone="Asia/Ho_Chi_Minh"
    >
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <CanaryAccessPanel />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('Canary access page', () => {
  it('keeps the entry when the same invitation is sent again', async () => {
    open();
    await screen.findByText('No one from outside is invited');
    await waitFor(() => expect(gets.length).toBeGreaterThan(0));
    type('Email', 'visitor@example.test');
    post = () => Promise.reject(new TypeError('offline'));
    click('Invite');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "can't tell whether this worked"
    );
    post = () => answer(200, { ok: true });
    click('Invite');
    await waitFor(() => expect(screen.getByLabelText('Email')).toHaveValue(''));

    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject(token);
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[0]).toMatchObject({
      action: 'invite',
      email: 'visitor@example.test',
    });

    await waitFor(() => expect(gets.length).toBeGreaterThan(0));
    type('Email', 'visitor@example.test');
    click('Invite');
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[2]?.id).not.toBe(posts[0]?.id);
  });

  it.each([
    [403, 'second_step', 'confirm your second step'],
    [403, 'forbidden', "You can't change this"],
    [409, 'already_invited', 'already has an open invitation'],
    [400, 'invalid', 'Check the address and the date'],
    [503, 'unavailable', "can't tell whether this worked"],
  ])('explains a refusal (%s %s)', async (status, code, text) => {
    open();
    await waitFor(() => expect(gets.length).toBeGreaterThan(0));
    type('Email', 'visitor@example.test');
    post = () => answer(status, { code, error: code });
    click('Invite');
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByLabelText('Email')).toHaveValue('visitor@example.test');
  });

  it('asks before ending access, and keeps the question after an error', async () => {
    const anna = person('anna', 'active');
    list = () => answer(200, { ...empty, items: [anna] });
    open();
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'End access for anna@example.test',
      })
    );
    expect(posts).toEqual([]);
    const question = within(await screen.findByRole('alertdialog'));
    post = () => answer(503, { code: 'unavailable', error: 'unavailable' });
    fireEvent.click(question.getByRole('button', { name: 'End access' }));
    expect(await question.findByRole('alert')).toBeVisible();
    post = () => answer(200, { ok: true });
    fireEvent.click(question.getByRole('button', { name: 'End access' }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    expect(posts[1]).toEqual(posts[0]);
    expect(posts).toEqual([
      { ...token, action: 'end', id: anna.id },
      { ...token, action: 'end', id: anna.id },
    ]);
  });

  it('shows states and days, and deletes only what has ended', async () => {
    const ended = person('berta', 'ended', {
      endedAt: '2027-01-10T23:30:00+00:00',
    });
    list = () =>
      answer(200, {
        ...empty,
        items: [person('ann', 'active'), person('carl', 'invited'), ended],
      });
    open();
    const row = async (email: string) =>
      within((await screen.findByText(email)).closest('li') as HTMLElement);

    const invited = await row('carl@example.test');
    expect(invited.getByText('Invited')).toBeVisible();
    expect(invited.getByText('Ends Mar 1, 2027')).toBeVisible();
    expect(invited.getByText('Can accept until Jan 31, 2027')).toBeVisible();
    const active = await row('ann@example.test');
    expect(active.queryByText(/Can accept/)).not.toBeInTheDocument();
    const past = await row('berta@example.test');
    // A day later in Vietnam: everybody reads the day in UTC.
    expect(past.getByText('Ended Jan 10, 2027')).toBeVisible();

    fireEvent.click(past.getByRole('button'));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    await waitFor(() =>
      expect(posts).toEqual([{ ...token, action: 'forget', id: ended.id }])
    );
  });

  it('loads older people after the last one shown', async () => {
    const first = person('ann', 'active');
    list = (url) =>
      answer(
        200,
        url.search
          ? { ...empty, items: [person('dora', 'ended')] }
          : { ...empty, items: [first], more: true }
      );
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByText('dora@example.test');
    expect(Object.fromEntries(new URLSearchParams(gets[1]))).toEqual({
      before: first.invitedAt,
      beforeId: first.id,
    });
    expect(
      screen.queryByRole('button', { name: 'Load more' })
    ).not.toBeInTheDocument();
  });

  it.each(['en', 'vi'] as const)(
    'shows the matching rule on conflicts and reported installs (%s)',
    async (locale) => {
      const copy = (locale === 'en' ? en : vi_)['canary-access'];
      const block = {
        id: '00000000-0000-4000-8000-000000000099',
        email: 'original@tuturuuu.com',
      };
      const email = 'renamed+tag@tuturuuu.com';
      let reports = 0;
      list = (url) => {
        if (!url.pathname.endsWith('/installs')) return answer(200, empty);
        reports++;
        return answer(200, {
          people: [
            {
              personId: block.id,
              email,
              access: 'blocked',
              block,
              installs: [],
            },
          ],
          next: null,
        });
      };
      post = () => answer(409, { code: 'blocked', error: 'blocked', block });
      open(locale);
      await screen.findByText(copy.blocks.hint);
      expect(reports).toBe(0);
      type(copy.blocks.email, email);
      click(copy.blocks.allow);
      const conflict = await screen.findByRole('alert');
      expect(conflict).toHaveTextContent(block.email);
      expect(conflict).toHaveTextContent(block.id);
      expect(posts[0]).toMatchObject({
        action: 'except',
        rule: 'allowed',
        email,
      });
      click(copy.reports.show);
      const row = await screen.findByText(new RegExp('renamed'));
      expect(row).toHaveTextContent(block.email);
      expect(row).toHaveTextContent(block.id);
      expect(reports).toBe(1);
      click(copy.reports.hide);
      expect(row).not.toBeInTheDocument();
    }
  );

  it('requires an explicit action for an address', async () => {
    open();
    const input = await screen.findByLabelText('Team address');
    type('Team address', 'team@tuturuuu.com');
    for (const name of ['Block', 'Allow']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute(
        'type',
        'button'
      );
    }
    fireEvent.keyDown(input, { key: 'Enter' });
    const form = input.closest('form');
    if (form) fireEvent.submit(form);
    expect(posts).toHaveLength(0);
  });

  it.each(['en', 'vi'] as const)(
    'removes an individual allowance by address (%s)',
    async (locale) => {
      const entry = {
        id: '00000000-0000-4000-8000-000000000091',
        email: 'team@tuturuuu.com',
        rule: 'allowed',
      };
      list = () => answer(200, { ...empty, exceptions: [entry] });
      open(locale);
      const name =
        locale === 'en'
          ? 'Remove allowance for team@tuturuuu.com'
          : 'Gỡ quyền riêng của team@tuturuuu.com';
      fireEvent.click(await screen.findByRole('button', { name }));
      await waitFor(() =>
        expect(posts).toEqual([{ ...token, action: 'unexcept', id: entry.id }])
      );
    }
  );

  it('blocks a team address and lifts the block', async () => {
    const block = {
      id: '00000000-0000-4000-8000-000000000099',
      email: 'team-one@tuturuuu.com',
      blockedAt: '2027-01-01T00:00:00+00:00',
    };
    list = () => answer(200, { ...empty, blocks: [block] });
    open();
    await screen.findByText(block.email);
    type('Team address', 'team-two@tuturuuu.com');
    click('Block');
    await waitFor(() =>
      expect(screen.getByLabelText('Team address')).toHaveValue('')
    );
    click('Lift the block for team-one@tuturuuu.com');
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[0]).toMatchObject({
      ...token,
      action: 'except',
      rule: 'blocked',
      email: 'team-two@tuturuuu.com',
    });
    expect(posts[1]).toEqual({ ...token, action: 'unexcept', id: block.id });
  });

  it('offers another try when the list fails, in Vietnamese too', async () => {
    list = () => answer(503, { code: 'unavailable', error: 'unavailable' });
    open('vi');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Không tải được danh sách.'
    );
    expect(screen.queryByText('Chưa mời ai bên ngoài')).not.toBeInTheDocument();
    list = () => answer(200, empty);
    click('Thử lại');
    await screen.findByText('Chưa mời ai bên ngoài');
  });

  it('lets access end tomorrow at the earliest and after a year at most', () => {
    expect(dayLimits(Date.parse('2027-12-31T23:59:00Z'))).toEqual({
      first: '2028-01-01',
      last: '2028-12-30',
    });
  });
});
