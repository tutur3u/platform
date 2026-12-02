import {
  AI_BROKER_REFUSAL_HEADER,
  type AiProviderFetchInit,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../call/server/room-service', () => ({ callRoomService: f.call }));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import { roomMiraProviderFetch } from './room-mira-provider-fetch';

const ANALYSIS_FENCE = {
  dispatch: 'activities.assessment.analysis.dispatch',
  check: 'activities.assessment.analysis.check',
  release: 'activities.assessment.analysis.release',
  key: 'requestId',
} as const;
const model = {
  id: 'google/gemini-3.1-flash-lite',
  providerModelId: 'gemini-3.1-flash-lite',
  inputPricePerToken: 0.25 / 1e6,
  outputPricePerToken: 1.5 / 1e6,
  cacheReadPricePerToken: null,
  tieredPricing: false,
};
const access = { user: { id: 'host' } } as never;
const url = 'https://generativelanguage.googleapis.com/v1beta/models/x';
const answer = () =>
  new Response(JSON.stringify({ candidates: [{}], usageMetadata: {} }), {
    status: 200,
  });

/** The room's answers: a lease is admitted; `check` reports `current`. */
function room(current: boolean) {
  f.call.mockImplementation(async (_access, command: { action: string }) => {
    if (command.action === ANALYSIS_FENCE.dispatch)
      return { ok: true, expiresInMs: 10_000 };
    if (command.action === ANALYSIS_FENCE.check) return { current };
    return { current };
  });
}
const actions = () =>
  f.call.mock.calls.map(
    ([, command]) => (command as { action: string }).action
  );

beforeEach(() => {
  vi.resetAllMocks();
});

it('sends nothing when a withdrawal lands between the lease and transport', async () => {
  room(false);
  const upstream = vi.fn(async () => answer());
  const provider = roomMiraProviderFetch(
    access,
    'run-1',
    model,
    upstream,
    undefined,
    ANALYSIS_FENCE
  );
  await expect(provider.fetch(url)).rejects.toMatchObject({
    code: 'MIRA_ROOM_CONSENT_REQUIRED',
  });
  expect(upstream).not.toHaveBeenCalled();
  expect(provider.sent()).toBe(false);
  expect(actions()).toEqual([
    ANALYSIS_FENCE.dispatch,
    ANALYSIS_FENCE.check,
    ANALYSIS_FENCE.release,
  ]);
  // Every later request is refused without asking the room again.
  await expect(provider.fetch(url)).rejects.toMatchObject({ status: 409 });
  expect(f.call).toHaveBeenCalledTimes(3);
});

it('checks the lease immediately before transport when consent holds', async () => {
  room(true);
  const upstream = vi.fn(async () => {
    expect(actions()).toEqual([ANALYSIS_FENCE.dispatch, ANALYSIS_FENCE.check]);
    return answer();
  });
  const provider = roomMiraProviderFetch(
    access,
    'run-1',
    model,
    upstream,
    undefined,
    ANALYSIS_FENCE
  );
  await expect(provider.fetch(url)).resolves.toBeInstanceOf(Response);
  expect(upstream).toHaveBeenCalledOnce();
  expect(actions()).toEqual([
    ANALYSIS_FENCE.dispatch,
    ANALYSIS_FENCE.check,
    ANALYSIS_FENCE.release,
  ]);
});

it('treats a check the room cannot answer as a withdrawal', async () => {
  room(true);
  f.call.mockImplementation(async (_access, command: { action: string }) => {
    if (command.action === ANALYSIS_FENCE.dispatch)
      return { ok: true, expiresInMs: 10_000 };
    if (command.action === ANALYSIS_FENCE.check)
      throw Object.assign(new Error('room unavailable'), { status: 503 });
    return { current: true };
  });
  const upstream = vi.fn(async () => answer());
  const provider = roomMiraProviderFetch(
    access,
    'run-1',
    model,
    upstream,
    undefined,
    ANALYSIS_FENCE
  );
  await expect(provider.fetch(url)).rejects.toMatchObject({
    code: 'MIRA_ROOM_CONSENT_REQUIRED',
  });
  expect(upstream).not.toHaveBeenCalled();
});

it('passes the held lease as a broker callback and preserves its refusal', async () => {
  room(false);
  const broker = vi.fn(async (_input: unknown, init: AiProviderFetchInit) => {
    expect(actions()).toEqual([ANALYSIS_FENCE.dispatch]);
    expect(await init.providerSendFence?.check()).toBe(false);
    return new Response(null, {
      status: 409,
      headers: { [AI_BROKER_REFUSAL_HEADER]: 'fence_refused' },
    });
  });
  const provider = roomMiraProviderFetch(
    access,
    'run-1',
    model,
    broker as typeof fetch,
    undefined,
    ANALYSIS_FENCE,
    true
  );
  await expect(provider.fetch(url)).rejects.toMatchObject({
    code: 'MIRA_ROOM_CONSENT_REQUIRED',
  });
  expect(provider.withdrawn()).toMatchObject({ status: 409 });
  expect(provider.sent()).toBe(false);
  expect(actions()).toEqual([
    ANALYSIS_FENCE.dispatch,
    ANALYSIS_FENCE.check,
    ANALYSIS_FENCE.release,
  ]);
});
