import {
  AI_BROKER_DISPATCH_HEADER,
  AI_BROKER_HEADERS,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brokerFetch } from './broker';
import {
  env,
  fakeDb,
  payloadRow,
  rolloutTestTime,
  SECRET,
  USER,
  WS,
} from './broker-test-fixtures';

vi.mock(
  '@tuturuuu/utils/workspace-secrets/ai-byok-approval',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/utils/workspace-secrets/ai-byok-approval')
    >()),
    AI_BYOK_APPROVAL: (await import('./broker-test-fixtures'))
      .byokApprovalFixture,
  })
);

beforeEach(() => vi.spyOn(Date, 'now').mockReturnValue(rolloutTestTime));
afterEach(() => vi.restoreAllMocks());

function assessmentRequest() {
  return new Request('https://api.openai.com/v1/chat/completions', {
    body: '{}',
    headers: {
      [AI_BROKER_HEADERS.provider]: 'openai',
      [AI_BROKER_HEADERS.actor]: USER,
      [AI_BROKER_HEADERS.feature]: 'meet_private_chat',
      [AI_BROKER_HEADERS.group]: 'meet',
      [AI_BROKER_HEADERS.source]: 'workspace',
      [AI_BROKER_HEADERS.keyRef]: `${SECRET}:2`,
      [AI_BROKER_HEADERS.wsId]: WS,
    },
    method: 'POST',
  });
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('the Meet provider send fence', () => {
  it.each(['withdrawal', 'room end'])(
    'sends nothing when %s lands during credential resolution',
    async (change) => {
      const row = await payloadRow('active', ['meet']);
      const { promise, resolve } = deferred();
      const { promise: started, resolve: credentialStarted } = deferred();
      const { db } = fakeDb({
        get_workspace_ai_provider_key_payload: async () => {
          credentialStarted();
          await promise;
          return [row];
        },
      });
      let room = 'live';
      const check = vi.fn(async () => room === 'live');
      const upstream = vi.fn();
      const pending = brokerFetch(
        { db, env, upstream },
        'meet',
        assessmentRequest(),
        { check, deadline: rolloutTestTime + 10_000 }
      );
      await started;
      expect(check).not.toHaveBeenCalled();
      room = change;
      resolve();
      const response = await pending;
      expect(response.status).toBe(409);
      expect(response.headers.get(AI_BROKER_DISPATCH_HEADER)).toBe('not_sent');
      expect(await response.json()).toMatchObject({ code: 'fence_refused' });
      expect(check).toHaveBeenCalledOnce();
      expect(upstream).not.toHaveBeenCalled();
    }
  );

  it('forwards an allowed Meet request immediately after the callback', async () => {
    const row = await payloadRow('active', ['meet']);
    const { calls, db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    const check = vi.fn(async () => {
      expect(calls.at(-1)?.name).toBe('admit_workspace_ai_provider_key_use');
      return true;
    });
    const upstream = vi.fn(async () => {
      expect(check).toHaveBeenCalledOnce();
      return new Response('{}');
    });
    const response = await brokerFetch(
      { db, env, upstream },
      'meet',
      assessmentRequest(),
      { check, deadline: rolloutTestTime + 10_000 }
    );
    expect(response.ok).toBe(true);
    expect(upstream).toHaveBeenCalledOnce();
  });
});
