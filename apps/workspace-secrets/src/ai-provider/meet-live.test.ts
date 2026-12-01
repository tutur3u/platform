import { MEET_GEMINI_LIVE_MODEL } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  env,
  fakeDb,
  KEY,
  payloadRow,
  SECRET,
  USER,
  WS,
} from './broker-test-fixtures';
import { mintMeetLiveKeyToken } from './meet-live';

describe('Meet Live workspace keys', () => {
  const input = {
    wsId: WS,
    actorId: USER,
    keyRef: `${SECRET}:2`,
    feature: 'meet_room_voice' as const,
  };

  it('mints a bounded token only after auditing the current Google key', async () => {
    const row = await payloadRow('active', ['meet'], 'AI_PROVIDER_KEY:google');
    const { calls, db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    const upstream = vi.fn<typeof fetch>(async (input, init) => {
      const request = new Request(input, init);
      expect(calls.at(-1)).toMatchObject({
        name: 'admit_workspace_ai_provider_key_use',
        args: {
          p_actor_user_id: USER,
          p_feature: 'meet_room_voice',
          p_provider: 'google',
        },
      });
      expect(request.url).toBe(
        'https://generativelanguage.googleapis.com/v1alpha/auth_tokens'
      );
      expect(request.headers.get('x-goog-api-key')).toBe(KEY);
      expect(request.redirect).toBe('manual');
      expect(await request.json()).toMatchObject({
        uses: 1,
        fieldMask: 'model,generationConfig.responseModalities',
        bidiGenerateContentSetup: {
          model: `models/${MEET_GEMINI_LIVE_MODEL}`,
          generationConfig: { responseModalities: ['AUDIO'] },
        },
      });
      return Response.json({ name: 'auth_tokens/test-live' });
    });
    const result = await mintMeetLiveKeyToken({ db, env, upstream }, input);
    expect(result).toEqual({ status: 'ok', token: 'auth_tokens/test-live' });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('refuses to mint after the key revision changes', async () => {
    const row = await payloadRow('active', ['meet'], 'AI_PROVIDER_KEY:google');
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
      admit_workspace_ai_provider_key_use: () => 'key_changed',
    });
    const upstream = vi.fn();
    await expect(
      mintMeetLiveKeyToken({ db, env, upstream }, input)
    ).resolves.toEqual({
      status: 'key_changed',
    });
    expect(upstream).not.toHaveBeenCalled();
  });
});
