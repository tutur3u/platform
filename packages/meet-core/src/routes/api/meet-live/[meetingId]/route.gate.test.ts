import { afterEach, expect, it, vi } from 'vitest';
import {
  actorId,
  bind,
  call,
  f,
  meetingId,
  sessionId,
  version,
} from './phase-a-fixture';
import { POST as review } from './review/route';
import { POST as live } from './route';

const isMeetingNotesAdmin = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/notes-admin', () => ({
  isMeetingNotesAdmin,
}));
// Mira AI data consent has its own route-ai-consent tests.
vi.mock('../../../../features/call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: async () => undefined,
}));
vi.mock('@tuturuuu/supabase/next/server', async () => ({
  createAdminClient: async () => ({
    schema: (await import('./phase-a-fixture')).noRoomAiSettings,
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: { id: actorId, app_metadata: {} } },
        }),
      },
    },
  }),
}));
vi.mock('@opennextjs/cloudflare', async () =>
  (await import('./phase-a-fixture')).phaseAModules.cloudflare()
);
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', async () =>
  (await import('./phase-a-fixture')).phaseAModules.callAccess()
);
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', async () =>
  (await import('./phase-a-fixture')).phaseAModules.roomService()
);
vi.mock('../../../../features/live-assistant/server/demo-authority', async () =>
  (await import('./phase-a-fixture')).phaseAModules.demoAuthority()
);
vi.mock('@tuturuuu/meet-core/features/live-assistant/token', async () =>
  (await import('./phase-a-fixture')).phaseAModules.token()
);

it('denies room start before env, consent, token, or Durable Object work', async () => {
  f.cloudflare.mockRejectedValue(new Error('Synthetic bindings unavailable'));
  const response = await call(live, {
    action: 'start',
    mode: 'room',
    timezone: 'UTC',
    audioPolicy: 'participant-opt-in',
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    error:
      'Room Mira is unavailable. Use Private Mira after choosing Continue.',
  });
  expect(f.cloudflare).not.toHaveBeenCalled();
  expect(f.sign).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
});
it('refuses a private token before a persisted current account click', async () => {
  for (const choice of [
    null,
    { ...f.choice!, choice: 'mute' },
    { ...f.choice!, accountId: 'another' },
    { ...f.choice!, meetingId: 'another' },
  ]) {
    f.choice = choice;
    expect(
      (await call(live, { action: 'start', mode: 'personal', timezone: 'UTC' }))
        .status
    ).toBe(403);
  }
  expect(f.sign).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
});
it('keeps kill switch and absent explicit enable off for a qualified actor', async () => {
  for (const disabled of ['true', '', undefined]) {
    bind(disabled);
    expect(
      (await call(live, { action: 'start', mode: 'personal', timezone: 'UTC' }))
        .status
    ).toBe(403);
  }
  expect(f.sign).not.toHaveBeenCalled();
});
it('denies an eligible actor with persisted Continue when the operator kill secret is set', async () => {
  bind('false', { MEET_AI_KILL_SWITCH: 'true' });
  const response = await call(live, {
    action: 'start',
    mode: 'personal',
    timezone: 'UTC',
  });
  expect(response.status).toBe(403);
  expect(f.sign).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
});

it('does not admit an unattested team or guest even when a choice exists', async () => {
  f.authorized = false;
  expect(
    (await call(live, { action: 'start', mode: 'personal', timezone: 'UTC' }))
      .status
  ).toBe(403);
  f.authorized = true;
  f.member = false;
  expect(
    (await call(live, { action: 'start', mode: 'personal', timezone: 'UTC' }))
      .status
  ).toBe(403);
  expect(f.fetch).not.toHaveBeenCalled();
});
it.each([
  { action: 'start', mode: 'personal', timezone: 'UTC' },
  { action: 'resume', sessionId },
])(
  'returns the stable workspace refusal if Live detects a withdrawal during $action',
  async (action) => {
    f.fetch.mockResolvedValueOnce(
      Response.json({ code: 'MIRA_WORKSPACE_UNAVAILABLE' }, { status: 403 })
    );
    const response = await call(live, action);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 'MIRA_WORKSPACE_UNAVAILABLE',
    });
    expect(f.sign).not.toHaveBeenCalled();
  }
);

it('records mute only after private stop succeeds, and never mints a token for a choice', async () => {
  f.sessions = [sessionId];
  const response = await call(live, {
    action: 'choice',
    choice: 'mute',
    version,
  });
  expect(response.status).toBe(200);
  expect(f.order.indexOf('stop')).toBeLessThan(
    f.order.indexOf('mira.private.choice')
  );
  expect(f.sign).not.toHaveBeenCalled();
});
it('does not persist mute after an uncertain stop', async () => {
  f.sessions = [sessionId];
  f.fetch.mockResolvedValue(new Response(null, { status: 503 }));
  expect(
    (await call(live, { action: 'choice', choice: 'mute', version })).status
  ).toBe(503);
  expect(f.order).not.toContain('mira.private.choice');
});
it('rejects a stale notice version and disables room/workspace review', async () => {
  expect(
    (
      await call(live, {
        action: 'choice',
        choice: 'continue',
        version: 'stale',
      })
    ).status
  ).toBe(400);
  expect(
    (await call(review, { sessionId, reviewId: meetingId, approved: true }))
      .status
  ).toBe(403);
  expect(f.sign).not.toHaveBeenCalled();
});

it('rejects legacy public and private mention bodies without forwarding any author or history', async () => {
  const { POST: publicChat } =
    await import('../../meet-call/[meetingId]/assistant/route');
  const { POST: privateChat } =
    await import('../../meet-call/[meetingId]/assistant/personal/route');
  // Room chat accepts only a stored room message id; legacy free-form
  // bodies are invalid before any authority, context or provider work.
  for (const [handler, status] of [
    [publicChat, 400],
    [privateChat, 403],
  ] as const)
    for (const body of ['@Tuturuuu hello', '@ttr hello', '@mira hello'])
      expect(
        (
          await call(handler, {
            body,
            audience: 'everyone',
            history: [{ author: 'other', text: 'excluded' }],
          })
        ).status
      ).toBe(status);
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.sign).not.toHaveBeenCalled();
});

it('rejects recovery consent for a different account before touching its choice', async () => {
  const response = await call(live, {
    action: 'choice',
    choice: 'continue',
    version,
    expectedActorId: sessionId,
  });
  expect(sessionId).not.toBe(actorId);
  expect(response.status).toBe(403);
  expect(f.callRoom).not.toHaveBeenCalled();
});

it('does not record recovery consent for an ineligible workspace', async () => {
  f.authorized = false;
  const response = await call(live, {
    action: 'choice',
    choice: 'continue',
    version,
    expectedActorId: actorId,
  });
  expect(response.status).toBe(403);
  expect(f.callRoom.mock.calls).toHaveLength(1);
  expect(f.callRoom.mock.calls[0]?.[1]).toEqual({
    action: 'mira.private.read',
  });
});

afterEach(() => vi.unstubAllEnvs());

it('refuses private Continue without account confirmation under Meet UX v2', async () => {
  vi.stubEnv('MEET_UX_V2', 'true');
  const response = await call(live, {
    action: 'choice',
    choice: 'continue',
    version,
    expectedActorId: actorId,
  });
  expect(response.status).toBe(403);
  expect(f.order).toEqual(['mira.private.read']);
  expect(f.sign).not.toHaveBeenCalled();
});

it.each([
  { role: 'host', host: true, coHost: false, draft: true },
  { role: 'co-host', host: false, coHost: true, draft: true },
  { role: 'attendee', host: false, coHost: false, draft: false },
])(
  'advertises the correct Private Mira capabilities for a $role',
  async ({ host, coHost, draft }) => {
    f.host = host;
    f.roomAdmin = coHost;
    const response = await call(live, { action: 'policy' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      capabilities: { draft, editDocs: true, suggestCode: host },
    });
  }
);

it('withholds capabilities when private policy denies access', async () => {
  f.choice = { ...f.choice!, choice: 'mute' };
  expect(
    await (await call(live, { action: 'policy' })).json()
  ).not.toHaveProperty('capabilities');
  f.choice = { ...f.choice!, choice: 'continue' };
  f.authorized = false;
  expect(
    await (await call(live, { action: 'policy' })).json()
  ).not.toHaveProperty('capabilities');
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.sign).not.toHaveBeenCalled();
});

vi.mock('@tuturuuu/ai/credits/check-credits', async () =>
  (await import('./phase-a-fixture')).phaseAModules.creditAdmission()
);
