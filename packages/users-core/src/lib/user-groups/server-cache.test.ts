import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedGroupCourseManagedStatus } from './server-cache';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('react', () => ({
  cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));

function makeSupabaseMock(state: {
  group?: { id: string; is_course_published?: boolean | null } | null;
  module?: { id: string } | null;
  test?: { id: string } | null;
}) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => {
          if (table === 'workspace_user_groups') {
            return {
              eq: () => ({
                maybeSingle: async () => ({
                  data: state.group ?? null,
                  error: null,
                }),
              }),
            };
          }
          if (table === 'workspace_course_modules') {
            return {
              limit: () => ({
                maybeSingle: async () => ({
                  data: state.module ?? null,
                  error: null,
                }),
              }),
            };
          }
          if (table === 'course_tests') {
            return {
              limit: () => ({
                maybeSingle: async () => ({
                  data: state.test ?? null,
                  error: null,
                }),
              }),
            };
          }
          throw new Error(`Unexpected table ${table}`);
        },
      }),
    }),
  };
}

describe('getCachedGroupCourseManagedStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns false for an ordinary unpublished Contacts group without modules or tests', async () => {
    mocks.admin.mockResolvedValue(
      makeSupabaseMock({
        group: { id: 'g1', is_course_published: false },
        module: null,
        test: null,
      })
    );

    await expect(getCachedGroupCourseManagedStatus('ws-1', 'g1')).resolves.toBe(
      false
    );
  });

  it('returns true when is_course_published is true', async () => {
    mocks.admin.mockResolvedValue(
      makeSupabaseMock({
        group: { id: 'g1', is_course_published: true },
        module: null,
        test: null,
      })
    );

    await expect(getCachedGroupCourseManagedStatus('ws-1', 'g1')).resolves.toBe(
      true
    );
  });

  it('returns true when workspace_course_modules has a row for the group', async () => {
    mocks.admin.mockResolvedValue(
      makeSupabaseMock({
        group: { id: 'g1', is_course_published: false },
        module: { id: 'mod-1' },
        test: null,
      })
    );

    await expect(getCachedGroupCourseManagedStatus('ws-1', 'g1')).resolves.toBe(
      true
    );
  });

  it('returns true when course_tests has a row for the group', async () => {
    mocks.admin.mockResolvedValue(
      makeSupabaseMock({
        group: { id: 'g1', is_course_published: false },
        module: null,
        test: { id: 'test-1' },
      })
    );

    await expect(getCachedGroupCourseManagedStatus('ws-1', 'g1')).resolves.toBe(
      true
    );
  });

  it('fails closed (returns true) when group row is missing or publication flag is null', async () => {
    mocks.admin.mockResolvedValue(
      makeSupabaseMock({
        group: null,
        module: null,
        test: null,
      })
    );
    await expect(
      getCachedGroupCourseManagedStatus('ws-1', 'missing')
    ).resolves.toBe(true);

    mocks.admin.mockResolvedValue(
      makeSupabaseMock({
        group: { id: 'g1', is_course_published: null },
        module: null,
        test: null,
      })
    );
    await expect(getCachedGroupCourseManagedStatus('ws-1', 'g1')).resolves.toBe(
      true
    );
  });
});
