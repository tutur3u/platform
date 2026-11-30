import { expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ generate: vi.fn(), retain: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../../../../features/meeting-ai/server/workspace-gate', () => ({
  meetAiGateEnv: async () => ({}),
}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ ctx: { waitUntil: f.retain } }),
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  meetCallRoomRoute: async (
    _request: unknown,
    _id: unknown,
    _allowGuest: boolean,
    run: (access: unknown) => Promise<unknown>
  ) => Response.json(await run({ user: { id: 'actor' } })),
}));
vi.mock('../../../../../features/call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: async () => {},
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/server/assistant-generation',
  () => ({
    generateMeetAssistant: f.generate,
  })
);
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: Error,
}));

import { POST } from './route';

it.each([false, true])(
  'passes cancellation to room generation with streaming %s',
  async (streaming) => {
    let started = () => {};
    const admission = new Promise<void>((resolve) => {
      started = resolve;
    });
    const abort = new AbortController();
    f.generate.mockImplementationOnce(async (_access, input) => {
      input.stream?.open();
      started();
      await new Promise<void>((resolve) =>
        input.signal.addEventListener('abort', () => resolve(), { once: true })
      );
      return { aborted: input.signal.aborted };
    });
    const response = POST(
      new Request('https://meet.example/assistant', {
        method: 'POST',
        body: JSON.stringify({ messageId: 'mention' }),
        headers: {
          Accept: streaming ? 'application/x-ndjson' : 'application/json',
        },
        signal: abort.signal,
      }),
      { params: Promise.resolve({ meetingId: 'meeting' }) }
    );
    await admission;
    if (streaming) {
      await (await response).body?.cancel();
      await f.retain.mock.calls.at(-1)?.[0];
    } else {
      abort.abort();
      await expect((await response).json()).resolves.toEqual({ aborted: true });
    }
    expect(f.generate.mock.calls.at(-1)?.[1].signal.aborted).toBe(true);
  }
);
