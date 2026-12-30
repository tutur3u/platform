import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn() }));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (request: Request, context: unknown) => Promise<Response>) =>
    (request: Request) =>
      handler(request, mocks.session()),
}));

import { PATCH } from './route';

type Row = { user_id: string; full_name: string | null };

/**
 * The row rules of `user_private_details` for a signed-in person: they may
 * update their own row. Without an insert policy, Postgres refuses every
 * upsert, also when the row already exists.
 */
function signedInClient(rows: Row[], userId: string, updateError?: object) {
  return {
    from(table: string) {
      expect(table).toBe('user_private_details');
      return {
        upsert: async () => ({
          data: null,
          error: {
            code: '42501',
            message: 'new row violates row-level security policy',
          },
        }),
        update: (values: Partial<Row>) => ({
          eq: (_column: 'user_id', value: string) => ({
            select: () => ({
              maybeSingle: async () => {
                if (updateError) return { data: null, error: updateError };
                const row = rows.find(
                  ({ user_id }) => user_id === value && user_id === userId
                );
                if (!row) return { data: null, error: null };
                Object.assign(row, values);
                return { data: { user_id: row.user_id }, error: null };
              },
            }),
          }),
        }),
      };
    },
  };
}

const save = (body: unknown) =>
  (PATCH as unknown as (request: Request) => Promise<Response>)(
    new Request('https://tuturuuu.com/api/v1/users/me/full-name', {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
  );

describe('PATCH /api/v1/users/me/full-name', () => {
  let rows: Row[];

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    rows = [
      { user_id: 'me', full_name: null },
      { user_id: 'someone-else', full_name: 'Lan Anh' },
    ];
    mocks.session.mockReturnValue({
      user: { id: 'me' },
      supabase: signedInClient(rows, 'me'),
    });
  });

  it('saves the name on the own row only', async () => {
    const response = await save({ full_name: 'Minh Châu' });

    expect(response.status).toBe(200);
    expect(rows).toEqual([
      { user_id: 'me', full_name: 'Minh Châu' },
      { user_id: 'someone-else', full_name: 'Lan Anh' },
    ]);
  });

  it('does not report success when no row was changed', async () => {
    rows.shift();

    expect((await save({ full_name: 'Minh Châu' })).status).toBe(500);
  });

  it('does not report success when the database refuses the name', async () => {
    mocks.session.mockReturnValue({
      user: { id: 'me' },
      supabase: signedInClient(rows, 'me', { code: '42501' }),
    });

    expect((await save({ full_name: 'Minh Châu' })).status).toBe(500);
    expect(rows[0]?.full_name).toBeNull();
  });

  it('refuses an empty name', async () => {
    expect((await save({ full_name: '' })).status).toBe(400);
    expect(rows[0]?.full_name).toBeNull();
  });
});
