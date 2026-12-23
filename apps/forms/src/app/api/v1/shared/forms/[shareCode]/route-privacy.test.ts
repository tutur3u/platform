// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestFormDefinition } from '@/features/forms/test-support/form-fixtures';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  definition: vi.fn(),
  email: vi.fn(),
  user: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  isTurnstileError: () => false,
  verifyTurnstileToken: vi.fn(),
}));
vi.mock('@tuturuuu/email-service', () => ({
  sendWorkspaceEmail: mocks.email,
}));
vi.mock('@/features/forms/response-copy-email', () => ({
  getAuthenticatedUserContext: mocks.user,
  hasSentResponseCopyEmail: vi.fn(),
  maybeSendResponseCopyEmail: vi.fn(),
}));
vi.mock('@/features/forms/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/forms/server')>()),
  fetchFormDefinition: mocks.definition,
}));

import { GET, POST } from './route';

const FORM_ID = '50000000-0000-0000-0000-000000000001';
const LIST_ID = '50000000-0000-0000-0000-000000000099';
const SESSION_ID = '50000000-0000-0000-0000-000000000101';
const USER_ID = '50000000-0000-0000-0000-000000000040';
const ACCOUNT_EMAIL = 'ada@example.com';
const TEAM_EMAIL = 'team@example.com';
const NOW = '2026-12-22T00:00:00.000Z';

let accessMode: string;
let tasks: Record<string, unknown>[];

// Resolves every read to the row its table holds, whatever the filters.
function table(name: string) {
  const rows: Record<string, unknown> = {
    form_share_links: { id: 'link', form_id: FORM_ID, active: true },
    forms: {
      id: FORM_ID,
      ws_id: 'ws',
      creator_id: null,
      title: 'Survey',
      status: 'published',
      access_mode: accessMode,
      open_at: null,
      close_at: null,
      max_responses: null,
      updated_at: NOW,
    },
    form_sessions: { id: SESSION_ID, submitted_at: null },
    task_lists: { id: LIST_ID },
  };
  const result = { data: rows[name] ?? null, error: null };
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    is: () => query,
    limit: () => query,
    maybeSingle: async () => result,
    single: async () => ({ data: { id: 'task' }, error: null }),
    insert: (payload: Record<string, unknown>) => {
      if (name === 'tasks') tasks.push(payload);
      return query;
    },
  };
  return query;
}

const params = { params: Promise.resolve({ shareCode: 'share' }) };

beforeEach(() => {
  vi.resetAllMocks();
  accessMode = 'anonymous';
  tasks = [];
  mocks.admin.mockResolvedValue({
    from: table,
    schema: () => ({ from: table }),
    rpc: async () => ({
      data: {
        kind: 'submitted',
        response_id: 'response',
        submitted_at: NOW,
        replayed: false,
      },
      error: null,
    }),
  });
  const base = createTestFormDefinition();
  mocks.definition.mockResolvedValue({
    ...base,
    settings: {
      ...base.settings,
      notificationEmails: [TEAM_EMAIL],
      autoCreateTask: {
        enabled: true,
        listId: LIST_ID,
        titlePrefix: '[Internal]',
      },
    },
  });
  mocks.email.mockResolvedValue({ success: true });
  mocks.user.mockResolvedValue({
    user: { id: USER_ID },
    authenticatedEmail: ACCOUNT_EMAIL,
  });
});

describe('shared form privacy', () => {
  it.each([
    ['anonymous', false],
    ['authenticated', false],
    ['authenticated_email', true],
  ])(
    'on %s forms, team email and task carry the account email: %s',
    async (mode, disclosed) => {
      accessMode = mode;

      const response = await POST(
        new NextRequest('https://forms.test/api', {
          method: 'POST',
          body: JSON.stringify({ sessionId: SESSION_ID, answers: {} }),
        }),
        params
      );

      expect(response.status).toBe(201);
      expect(mocks.email).toHaveBeenCalledOnce();
      expect(tasks).toHaveLength(1);
      for (const output of [mocks.email.mock.calls[0], tasks[0]]) {
        const text = JSON.stringify(output);
        expect(text.includes(ACCOUNT_EMAIL)).toBe(disclosed);
        expect(text).not.toContain(USER_ID);
      }
    }
  );

  it('returns no team emails or task wiring from the public API', async () => {
    const response = await GET(
      new NextRequest('https://forms.test/api'),
      params
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(body).form.id).toBe(FORM_ID);
    expect(body).not.toContain(TEAM_EMAIL);
    expect(body).not.toContain(LIST_ID);
    expect(body).not.toContain('[Internal]');
    expect(JSON.parse(body).form.settings).toMatchObject({
      notificationEmails: [],
      autoCreateTask: { enabled: false, listId: null, titlePrefix: '' },
    });
  });
});
