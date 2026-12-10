import {
  AI_BROKER_HEADERS,
  AI_PROVIDER_ORIGINS,
  type AiProvider,
  workspaceAiProviderSecretName,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { describe, it, vi } from 'vitest';
import { env, fakeDb, rolloutTestTime, USER, WS } from './broker-test-fixtures';
import { brokerFetch } from './broker';
import { check, keyDirectory, readKey, step } from './byok-live-fixtures';
import {
  revokeWorkspaceAiProviderKey,
  saveWorkspaceAiProviderKey,
  testWorkspaceAiProviderKey,
} from './manage';
import { mintMeetLiveKeyToken } from './meet-live';

vi.mock('./platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./platform')>()),
  resolvePlatform: async () => ({ state: 'active', keyRef: 'platform:1' }),
}));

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

// Live providers reject token lifetimes in the past, so the send guard bounds
// them from wall time instead of the fixed grant below.
vi.mock('./rollout-grant', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rollout-grant')>()),
  sendUnderGrant: <T>(
    _env: unknown,
    _wsId: string,
    send: (grant: { now: number; expiresAt: number }) => T
  ) => {
    const now = Date.now();
    return send({ expiresAt: now + 3_600_000, now });
  },
}));

// Exercise the real allowlist against a disposable cohort at a fixed date.
// The clock sent to live providers still uses wall time.
vi.mock(
  '@tuturuuu/utils/workspace-secrets/ai-provider-protocol',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@tuturuuu/utils/workspace-secrets/ai-provider-protocol')
      >();
    return {
      ...actual,
      allowsWorkspaceAiProviderKeys: (
        ...[rollout, workspace]: Parameters<
          typeof actual.allowsWorkspaceAiProviderKeys
        >
      ) =>
        actual.allowsWorkspaceAiProviderKeys(
          rollout,
          workspace,
          rolloutTestTime
        ),
    };
  }
);

const cases = [
  {
    provider: 'google',
    file: 'gemini-key',
    invalidKey: 'fixture-unissued-google-key',
    group: 'meet',
    caller: 'meet',
    path: '/v1beta/models/gemini-3.5-flash-lite:generateContent',
    payload: {
      contents: [{ parts: [{ text: 'Reply with the single word READY.' }] }],
      generationConfig: { maxOutputTokens: 64 },
    },
  },
  {
    provider: 'openai',
    file: 'openai-key',
    invalidKey: 'fixture-unissued-openai-key',
    group: 'chat',
    caller: 'web',
    path: '/v1/chat/completions',
    payload: {
      model: 'gpt-4.1-mini',
      messages: [
        { role: 'user', content: 'Reply with the single word READY.' },
      ],
      max_completion_tokens: 32,
      store: false,
    },
  },
] as const;

function fixture(provider: AiProvider) {
  let row: Record<string, unknown> | undefined;
  const { calls, db } = fakeDb({
    begin_workspace_ai_provider_key_save: () => true,
    get_workspace_secret_credential: () => (row ? [row] : []),
    get_workspace_ai_provider_key: () => (row ? [row] : []),
    get_workspace_ai_provider_key_payload: () => (row ? [row] : []),
    put_workspace_ai_provider_key: (args) => {
      row = {
        allow_platform_fallback: false,
        ciphertext: args.p_ciphertext,
        enabled_groups: ['chat', 'meet'],
        kek_version: args.p_kek_version,
        name: workspaceAiProviderSecretName(provider),
        secret_id: args.p_secret_id,
        status: 'active',
        value_rev: 0,
        wrapped_dek: args.p_wrapped_dek,
      };
      return [{ secret_id: row.secret_id, status: 'ok', value_rev: 0 }];
    },
    revoke_workspace_ai_provider_key: () => {
      if (!row) return 'not_found';
      row = undefined;
      return 'ok';
    },
  });
  return { env, calls, db, row: () => row };
}

function save(
  deps: ReturnType<typeof fixture>,
  provider: AiProvider,
  key: string
) {
  return saveWorkspaceAiProviderKey(deps, {
    actorUserId: USER,
    apiKey: key,
    provider,
    requestId: crypto.randomUUID(),
    wsId: WS,
  });
}

async function mint(
  deps: ReturnType<typeof fixture>,
  keyRef: string,
  label: string
) {
  await step(`${label} ephemeral token`, async () => {
    let upstreamStatus = 0;
    const token = await mintMeetLiveKeyToken(
      {
        ...deps,
        upstream: async (input, init) => {
          const request = new Request(input, init);
          const body = (await request.clone().json()) as {
            uses?: number;
            expireTime?: string;
            newSessionExpireTime?: string;
          };
          const now = Date.now();
          check(
            body.uses === 1 &&
              Date.parse(body.expireTime ?? '') > now &&
              Date.parse(body.expireTime ?? '') <= now + 300_000 &&
              Date.parse(body.newSessionExpireTime ?? '') > now &&
              Date.parse(body.newSessionExpireTime ?? '') <= now + 30_000,
            'Live token request lacks one-use or expiry bounds'
          );
          const response = await fetch(request);
          upstreamStatus = response.status;
          return response;
        },
      },
      { actorId: USER, feature: 'meet_room_voice', keyRef, wsId: WS }
    );
    check(
      token.status === 'ok',
      `Live token mint failed (HTTP ${upstreamStatus})`
    );
  });
}

describe.skipIf(!keyDirectory)('live workspace-credential broker', () => {
  for (const entry of cases) {
    const { provider } = entry;
    it(`${provider} seals, generates, and revokes`, async (context) => {
      const key = await readKey(entry.file);
      if (!key) return context.skip('Private provider key file is absent');

      const deps = fixture(provider);
      const saved = await step(
        `${provider} write-only encrypted save`,
        async () => {
          const result = await save(deps, provider, key);
          check(result.status === 'ok', `Save failed (${result.status})`);
          const row = deps.row();
          check(
            typeof row?.ciphertext === 'string' &&
              typeof row.wrapped_dek === 'string' &&
              row.kek_version === 1 &&
              result.last4 === key.slice(-4) &&
              !JSON.stringify([row, deps.calls, result]).includes(key),
            'Save did not produce an encrypted, write-only credential'
          );
          return result;
        }
      );
      const failures: string[] = [];
      const run = async (label: string, operation: () => Promise<unknown>) => {
        await step(label, operation).catch(() => failures.push(label));
      };

      try {
        const dispatch = () =>
          brokerFetch(
            deps,
            entry.caller,
            new Request(new URL(entry.path, AI_PROVIDER_ORIGINS[provider]), {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                [AI_BROKER_HEADERS.provider]: provider,
                [AI_BROKER_HEADERS.source]: 'workspace',
                [AI_BROKER_HEADERS.group]: entry.group,
                [AI_BROKER_HEADERS.feature]: entry.group,
                [AI_BROKER_HEADERS.keyRef]: saved.keyRef,
                [AI_BROKER_HEADERS.actor]: USER,
                [AI_BROKER_HEADERS.wsId]: WS,
              },
              body: JSON.stringify(entry.payload),
              signal: AbortSignal.timeout(10_000),
            })
          );

        await run(`${provider} text generation`, async () => {
          const response = await dispatch();
          check(
            response.ok,
            `Text generation failed (HTTP ${response.status})`
          );
          const body = (await response.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ thought?: boolean; text?: string }> };
            }>;
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text =
            provider === 'google'
              ? body.candidates?.[0]?.content?.parts?.find(
                  (part) => !part.thought && part.text
                )?.text
              : body.choices?.[0]?.message?.content;
          check(
            typeof text === 'string' && /\bready\b/iu.test(text),
            'Expected generated text is missing'
          );
          check(
            deps.calls.at(-1)?.name === 'admit_workspace_ai_provider_key_use',
            'Workspace key was not admitted before inference'
          );
        });
        if (provider === 'google') {
          await mint(deps, saved.keyRef, provider).catch(() =>
            failures.push(`${provider} ephemeral token`)
          );
        }
        await run(
          `${provider} revoke and refuse retained key reference`,
          async () => {
            const result = await revokeWorkspaceAiProviderKey(deps, {
              actorKind: 'user',
              actorUserId: USER,
              provider,
              wsId: WS,
            });
            check(
              result.status === 'ok' && !deps.row(),
              'Encrypted fixture was not removed'
            );
            const tested = await testWorkspaceAiProviderKey(deps, {
              actorUserId: USER,
              provider,
              wsId: WS,
            });
            const response = await dispatch();
            check(
              tested.status === 'not_found' && response.status === 409,
              'Revoked credential remains usable'
            );
            await response.body?.cancel();
          }
        );
      } finally {
        check(!deps.row(), 'Encrypted key fixture survived the run');
      }
      check(!failures.length, `Failed checks: ${failures.join(', ')}`);
    });

    it(`${provider} rejects an invalid key`, async (context) => {
      if (!(await readKey(entry.file)))
        return context.skip('Private provider key file is absent');
      const deps = fixture(provider);
      await step(`${provider} invalid credential`, async () => {
        const result = await save(deps, provider, entry.invalidKey);
        check(
          result.status === 'key_rejected',
          `Invalid key classified as ${result.status}`
        );
        check(!deps.row(), 'An invalid key was persisted');
      });
    });
  }
});
