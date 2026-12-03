import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createMiraStreamTools: vi.fn() }));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({ withoutPermission: () => false }),
  verifyWorkspaceMembershipType: async () => ({
    ok: true,
    membershipType: 'MEMBER',
  }),
}));
vi.mock('../../tools/context-builder', () => ({
  buildMiraContext: async () => {
    throw new Error('context unavailable');
  },
}));
vi.mock('../../tools/mira-tools', () => ({
  createMiraStreamTools: (
    ...args: Parameters<typeof mocks.createMiraStreamTools>
  ) => mocks.createMiraStreamTools(...args),
}));
vi.mock('../../tools/workspace-search-policy', () => ({
  workspaceAllowsGoogleSearch: async () => true,
}));
vi.mock('../../tools/workspace-context', () => ({
  resolveWorkspaceContextState: async () => ({
    workspaceContextId: 'workspace-1',
    wsId: 'workspace-1',
    name: 'Personal',
    personal: true,
    memberCount: 1,
  }),
}));
vi.mock('../mira-system-instruction', () => ({
  buildMiraSystemInstruction: () => 'instruction',
}));

function supabase() {
  const builder = {
    eq: () => builder,
    is: () => builder,
    maybeSingle: async () => ({ data: null, error: null }),
    select: () => builder,
  };
  return { from: () => builder } as unknown as TypedSupabaseClient;
}

async function toolContext(
  modelId: string,
  publicSearchQuestion: string | undefined
) {
  mocks.createMiraStreamTools.mockReturnValue({});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { prepareMiraRuntime } = await import('./route-mira-runtime');
  await prepareMiraRuntime({
    isMiraMode: true,
    modelId,
    publicSearchQuestion,
    wsId: 'workspace-1',
    request: new NextRequest('http://localhost/api/ai/chat'),
    userId: 'user-1',
    chatId: 'chat-1',
    supabase: supabase(),
  });
  error.mockRestore();
  return mocks.createMiraStreamTools.mock.calls.at(-1)?.[0];
}

beforeEach(() => {
  vi.resetModules();
  mocks.createMiraStreamTools.mockReset();
});

// An undefined question lets the search executor use the model-written query,
// so a Gemini model must always get a defined, possibly empty, question.
it.each(['', undefined])(
  'pins an empty typed question (%j) so Search cannot use the model query',
  async (question) => {
    const ctx = await toolContext('google/gemini-3-flash', question);
    expect(ctx).toHaveProperty('publicSearchQuestion', '');
  }
);

it('passes the typed question through for Gemini models', async () => {
  const ctx = await toolContext('google/gemini-3-flash', 'When is EduFest?');
  expect(ctx.publicSearchQuestion).toBe('When is EduFest?');
});
