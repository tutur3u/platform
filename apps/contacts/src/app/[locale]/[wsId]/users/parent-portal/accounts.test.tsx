import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The fixtures register the mocks, so they load before the component.
import { mocks, renderWithClient, wsId } from './parent-portal-client.fixtures';
import { canRename, daysLeft, nextStep, otherSteps } from './account-row';
import { Accounts } from './accounts';
import type { AccountList, ParentStatus, StudentParent } from './accounts-api';

const uuid = (n: number) =>
  `8e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const portal = `/api/v1/workspaces/${wsId}/parent-portal`;
const parentOf = (
  n: number,
  status: ParentStatus,
  over: Partial<StudentParent> = {}
): StudentParent => ({
  guardianId: uuid(n),
  linkId: null,
  verificationId: null,
  name: `Parent ${n}`,
  email: `parent${n}@example.test`,
  status,
  linkActive: false,
  expiresAt: null,
  ...over,
});
const student = (
  n: number,
  state: AccountList['students'][number]['state'],
  parents: StudentParent[]
) => ({
  contactId: uuid(n),
  name: `Child ${n}`,
  state,
  classes: ['Math'],
  parents,
});

const verified = parentOf(11, 'verified', {
  linkId: uuid(21),
  verificationId: uuid(31),
  linkActive: true,
});
const waiting = parentOf(12, 'to_verify', {
  linkId: uuid(22),
  linkActive: true,
});
const deleted = parentOf(14, 'account_deleted', { linkId: uuid(24) });
const list: AccountList = {
  counts: { all: 4, attention: 2, none: 1, invited: 0, verified: 1 },
  students: [
    student(1, 'verified', [verified]),
    student(2, 'attention', [waiting]),
    student(3, 'none', []),
    student(4, 'attention', [deleted]),
  ],
  page: { limit: 50, offset: 0, total: 4 },
};

type Init = { method?: string; body?: string };
let post: (body: Record<string, unknown>) => unknown;
const posts = () =>
  (mocks.json.mock.calls as [string, Init?][]).flatMap(([path, init]) =>
    init?.method
      ? [[path.slice(portal.length), JSON.parse(init.body ?? 'null')]]
      : []
  );
const reads = () =>
  (mocks.json.mock.calls as [string, Init?][]).flatMap(([path, init]) =>
    !init?.method && path.includes('/accounts')
      ? [path.slice(`${portal}/accounts`.length)]
      : []
  );
const forParent = (action: string, parent: string) =>
  `accounts.for_parent:${JSON.stringify({ action, parent })}`;
const press = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const pick = async (parent: string, action: string) => {
  const menu = await screen.findByRole('button', {
    name: forParent('accounts.manage', parent),
  });
  menu.focus();
  fireEvent.keyDown(menu, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
};
const dialog = async () => within(await screen.findByRole('dialog'));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('parent accounts', () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.json.mockReset();
    mocks.toastError.mockReset();
    mocks.toastSuccess.mockReset();
    post = () => ({});
    mocks.json.mockImplementation(async (path: string, init?: Init) => {
      if (init?.method) return post(JSON.parse(init.body ?? 'null'));
      return path.endsWith('/classes') ? { classes: [], unclassed: 0 } : list;
    });
  });

  it('offers one next step for each student', async () => {
    renderWithClient(<Accounts wsId={wsId} />);
    await screen.findByText('Child 1');
    const steps = screen
      .getAllByRole('listitem')
      .filter((item) => item.textContent?.includes('Child'))
      .map((item) => within(item).getAllByRole('button')[0]?.textContent);
    expect(steps).toEqual([
      'accounts.manage',
      'accounts.next.verify',
      'accounts.invite',
      'accounts.next.invite_again',
    ]);
  });

  it('invites a parent with a name and an email', async () => {
    renderWithClient(<Accounts wsId={wsId} />);
    await press('accounts.invite_for:{"child":"Child 3"}');
    const box = await dialog();
    const send = box.getByRole('button', {
      name: 'accounts.confirm.invite',
    }) as HTMLButtonElement;
    type('accounts.name', ' Lan ');
    type('accounts.email', 'lan@');
    expect(send.disabled).toBe(true);
    type('accounts.email', 'lan@example.test');
    fireEvent.click(send);
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
    expect(posts()).toEqual([
      [
        '/accounts',
        {
          action: 'invite',
          contactId: uuid(3),
          name: 'Lan',
          email: 'lan@example.test',
        },
      ],
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reads().length).toBeGreaterThan(1);
  });

  it('keeps what staff typed when an invite is refused', async () => {
    post = () => {
      throw Object.assign(new Error('x'), {
        code: 'parent_exists',
        status: 409,
      });
    };
    renderWithClient(<Accounts wsId={wsId} />);
    await press(forParent('accounts.next.invite_again', 'Parent 14'));
    fireEvent.click(
      (await dialog()).getByRole('button', { name: 'accounts.confirm.invite' })
    );
    expect((await screen.findByRole('alert')).textContent).toBe(
      'accounts.error.parent_exists'
    );
    expect(
      (screen.getByLabelText('accounts.email') as HTMLInputElement).value
    ).toBe('parent14@example.test');
    expect(posts()[0]?.[1]).toMatchObject({ guardianId: uuid(14) });
  });

  it('closes when the email fails, since the parent is listed by then', async () => {
    post = () => {
      throw Object.assign(new Error('x'), {
        code: 'email_failed',
        status: 502,
      });
    };
    renderWithClient(<Accounts wsId={wsId} />);
    await press(forParent('accounts.next.invite_again', 'Parent 14'));
    fireEvent.click(
      (await dialog()).getByRole('button', { name: 'accounts.confirm.invite' })
    );
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        'accounts.error.email_failed'
      )
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('verifies, stops, disconnects and removes after one question each', async () => {
    renderWithClient(<Accounts wsId={wsId} />);
    await press(forParent('accounts.next.verify', 'Parent 12'));
    expect(posts()).toEqual([]);
    const confirm = async (type: string) => {
      fireEvent.click(
        (await dialog()).getByRole('button', {
          name: `accounts.confirm.${type}`,
        })
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    await confirm('verify');
    await pick('Parent 11', 'accounts.action.stop');
    await confirm('stop');
    await pick('Parent 12', 'accounts.action.disconnect');
    await confirm('disconnect');
    await pick('Parent 14', 'accounts.action.remove');
    await confirm('remove');
    expect(posts()).toEqual([
      ['/families', { linkId: uuid(22) }],
      [`/families/${uuid(31)}/revoke`, { scope: 'family' }],
      ['/accounts', { action: 'disconnect', linkId: uuid(22) }],
      ['/accounts', { action: 'remove', guardianId: uuid(14) }],
    ]);
  });

  it('shows the email and saves a new name for the parent', async () => {
    renderWithClient(<Accounts wsId={wsId} />);
    await screen.findByText('parent11@example.test');
    await pick('Parent 11', 'accounts.action.rename');
    const save = (await dialog()).getByRole('button', {
      name: 'accounts.confirm.rename',
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.queryByLabelText('accounts.email')).toBeNull();
    type('accounts.name', ' Lan ');
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts()).toEqual([
      ['/accounts', { action: 'rename', guardianId: uuid(11), name: 'Lan' }],
    ]);
    expect(canRename(deleted)).toBe(true);
    expect(canRename({ ...deleted, guardianId: null })).toBe(false);
  });

  it('filters by stage and by search', async () => {
    renderWithClient(<Accounts wsId={wsId} />);
    await screen.findByText('Child 1');
    fireEvent.click(screen.getByRole('button', { name: /state\.attention/u }));
    await waitFor(() => expect(reads()).toContain('?state=attention'));
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'lan' },
    });
    await waitFor(() => expect(reads()).toContain('?q=lan&state=attention'));
  });

  it('never offers a step the server refuses', () => {
    const steps = (parent: StudentParent) => [
      nextStep(parent),
      ...otherSteps(parent),
    ];
    const linked = { linkId: uuid(1), linkActive: true };
    expect(steps(parentOf(1, 'invited'))).toEqual([
      'resend',
      'cancel',
      'remove',
    ]);
    expect(steps(parentOf(1, 'expired'))).toEqual(['invite_again', 'remove']);
    expect(steps(parentOf(1, 'stopped', linked))).toEqual([
      'reverify',
      'disconnect',
    ]);
    expect(steps(waiting)).toEqual(['verify', 'disconnect']);
    expect(steps(parentOf(1, 'stopped'))).toEqual(['invite_again', 'remove']);
    expect(steps(parentOf(1, 'unavailable', linked))).toEqual([
      null,
      'disconnect',
    ]);
    expect(steps(verified)).toEqual([null, 'stop']);
  });

  it('rounds the days an invite has left up', () => {
    const now = Date.parse('2026-12-30T00:00:00Z');
    expect(daysLeft('2027-01-07T01:00:00Z', now)).toBe(9);
    expect(daysLeft('2026-12-30T01:00:00Z', now)).toBe(1);
  });
});
