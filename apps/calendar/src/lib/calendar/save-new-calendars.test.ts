import { describe, expect, it, vi } from 'vitest';
import { saveNewCalendars } from './save-new-calendars';

type Saved = {
  auth_token_id: string | null;
  calendar_id: string;
  is_enabled: boolean;
};
const refused = { code: '42501', message: 'permission denied' };

async function save(
  saved: Saved[],
  failures: { insert?: object; select?: object } = {}
) {
  const insert = vi.fn(async (_rows: unknown) => ({
    error: failures.insert ?? null,
  }));
  const eq = vi.fn();
  const answer = Promise.resolve({
    data: failures.select ? null : saved,
    error: failures.select ?? null,
  });
  const query = Object.assign(answer, { eq });
  eq.mockReturnValue(query);
  const client = { from: () => ({ insert, select: () => query }) };
  const done = saveNewCalendars(client as never, {
    accountId: 'account',
    calendars: [
      { id: 'main', name: 'Main', color: '#111111', accessRole: 'owner' },
      { id: 'team', name: 'Team', color: '#222222', accessRole: 'reader' },
    ],
    provider: 'google',
    wsId: 'workspace',
  });
  return { done, eq, insert };
}

const row = (
  id: string,
  on: boolean,
  account: string | null = 'account'
): Saved => ({
  auth_token_id: account,
  calendar_id: id,
  is_enabled: on,
});

describe('the calendars a sign-in adds', () => {
  it('adds every calendar of a new account, switched on', async () => {
    const { done, eq, insert } = await save([]);
    await done;
    expect(eq.mock.calls).toEqual([
      ['ws_id', 'workspace'],
      ['provider', 'google'],
    ]);
    expect(insert).toHaveBeenCalledExactlyOnceWith([
      {
        ws_id: 'workspace',
        calendar_id: 'main',
        calendar_name: 'Main',
        is_enabled: true,
        color: '#111111',
        access_role: 'owner',
        auth_token_id: 'account',
        provider: 'google',
      },
      expect.objectContaining({ access_role: 'reader', calendar_id: 'team' }),
    ]);
  });

  it('adds only the missing one and never touches a switch', async () => {
    const { done, insert } = await save([row('main', false)]);
    await done;
    expect(insert).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ calendar_id: 'team' }),
    ]);
  });

  it('writes nothing when all are there', async () => {
    const { done, insert } = await save([
      row('main', false),
      row('team', true),
    ]);
    await done;
    expect(insert).not.toHaveBeenCalled();
  });

  it('does not switch a calendar on twice', async () => {
    const { done, insert } = await save([
      row('main', true, 'other'),
      row('team', false, 'other'),
      row('team', true, null),
    ]);
    await done;
    expect(insert).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ calendar_id: 'main', is_enabled: false }),
      expect.objectContaining({ calendar_id: 'team', is_enabled: true }),
    ]);
  });

  it('adds nothing when the saved ones cannot be read', async () => {
    const { done, insert } = await save([], { select: refused });
    await expect(done).rejects.toEqual(refused);
    expect(insert).not.toHaveBeenCalled();
  });

  it('reports a refused insert', async () => {
    const { done } = await save([], { insert: refused });
    await expect(done).rejects.toEqual(refused);
  });
});
