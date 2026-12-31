import { vi } from 'vitest';

type KindAnswer = {
  data: { personal: boolean | null } | null;
  error: { message: string } | null;
};

/** What the lookup of a workspace's kind can answer. */
export const workspaceKinds = {
  personal: async (): Promise<KindAnswer> => ({
    data: { personal: true },
    error: null,
  }),
  team: async (): Promise<KindAnswer> => ({
    data: { personal: false },
    error: null,
  }),
  'not said': async (): Promise<KindAnswer> => ({
    data: { personal: null },
    error: null,
  }),
  'not found': async (): Promise<KindAnswer> => ({ data: null, error: null }),
  refused: async (): Promise<KindAnswer> => ({
    data: null,
    error: { message: 'permission denied' },
  }),
  unreachable: async (): Promise<KindAnswer> => {
    throw new Error('fetch failed');
  },
};

export type WorkspaceKind = keyof typeof workspaceKinds;

/** Every answer that doesn't say "personal". */
export const notKnownPersonal = (
  Object.keys(workspaceKinds) as WorkspaceKind[]
).filter((kind) => kind !== 'personal');

/** The `workspaces` table of a fake client, for one lookup by id. */
export function workspaceKindQuery(kind: WorkspaceKind = 'personal') {
  const query = {
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(workspaceKinds[kind]),
    select: vi.fn(() => query),
  };
  return query;
}
