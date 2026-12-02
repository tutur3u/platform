import { describe, it } from 'vitest';
import {
  localLedger,
  loopback,
  meetLiveSetup,
  uuidPattern,
} from './byok-app-evidence';
import {
  check,
  keyDirectory,
  readKey,
  readPrivateFile,
  step,
} from './byok-live-fixtures';

const webUrl = process.env.BYOK_LIVE_WEB_URL;
const meetUrl = process.env.BYOK_LIVE_MEET_URL;

async function call(
  base: string,
  path: string,
  cookie: string,
  input?: { method: string; data?: unknown }
) {
  const target = new URL(base + path);
  const response = await fetch(target, {
    method: input?.method ?? 'GET',
    headers: {
      accept: 'application/json',
      'cache-control': 'no-cache',
      cookie,
      'content-type': 'application/json',
      origin: target.origin,
    },
    body: input?.data === undefined ? undefined : JSON.stringify(input.data),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  const body = await Promise.resolve()
    .then(() => JSON.parse(text || 'null'))
    .catch(() => null);
  return { body, status: response.status, text };
}

function checkStatus(actual: number, expected: number) {
  check(actual === expected, `Expected HTTP ${expected}, got HTTP ${actual}`);
}

describe.skipIf(!keyDirectory || !webUrl)(
  'local production BYOK application',
  () => {
    it('saves both keys and runs Meet Mira on Google with zero platform usage', async (context) => {
      const google = await readKey('gemini-key');
      const openai = await readKey('openai-key');
      if (!google || !openai)
        return context.skip('Private provider key files are absent');
      const web = loopback(webUrl);
      const meet = loopback(meetUrl);
      const {
        BYOK_LIVE_APP_SHA: sha,
        BYOK_LIVE_WORKSPACE: workspace,
        BYOK_LIVE_MEETING: meeting,
        BYOK_LIVE_ACTOR: actor,
        BYOK_LIVE_OUT_OF_COHORT_WORKSPACE: outside,
        BYOK_LIVE_LEDGER_URL: ledgerUrl,
        BYOK_LIVE_LEDGER_KEY_FILE: ledgerKeyFile,
        BYOK_LIVE_WEB_COOKIE_FILE: webCookieFile,
        BYOK_LIVE_MEET_COOKIE_FILE: meetCookieFile,
      } = process.env;
      check(
        sha &&
          /^[0-9a-f]{40}$/u.test(sha) &&
          workspace &&
          uuidPattern.test(workspace) &&
          meeting &&
          uuidPattern.test(meeting) &&
          actor &&
          uuidPattern.test(actor) &&
          outside &&
          uuidPattern.test(outside) &&
          outside !== workspace &&
          ledgerKeyFile &&
          webCookieFile &&
          meetCookieFile,
        'Exact app SHA, QA identities, and local credential files are required'
      );
      const webCookie = await readPrivateFile(webCookieFile, 16_384);
      const meetCookie = await readPrivateFile(meetCookieFile, 16_384);
      check(webCookie && meetCookie, 'Both local QA sessions are required');

      const ledgerSecret = await readPrivateFile(ledgerKeyFile, 4096);
      check(ledgerSecret, 'A local ledger read credential is required');
      const ledger = localLedger(
        loopback(ledgerUrl),
        ledgerSecret,
        workspace,
        actor
      );

      await step('Web and Meet exact production artifact', async () => {
        for (const base of [web, meet]) {
          const info = await call(base, '/api/build-info', '');
          check(
            info.status === 200 &&
              info.body?.environment === 'production' &&
              info.body?.commitHash === sha,
            'Local Worker does not serve the expected production build'
          );
        }
      });

      const wsApi = `/api/v1/workspaces/${workspace}`;
      const keys = `${wsApi}/ai-provider-keys`;
      const room = `/api/meet-call/${meeting}`;
      const settingsPath = `${room}/ai-settings`;
      const list = () => call(web, keys, webCookie);
      const currentKeys = await step('QA workspace and key preflight', list);
      check(
        currentKeys.status === 200 &&
          currentKeys.body?.available === true &&
          Array.isArray(currentKeys.body.keys) &&
          currentKeys.body.keys.length === 0,
        'QA workspace is unavailable or already stores provider keys'
      );

      await step('Authenticated workspace outside cohort refused', async () => {
        const path = `/api/v1/workspaces/${outside}/ai-provider-keys`;
        const result = await call(web, path, webCookie);
        check(
          result.status === 200 &&
            result.body?.available === false &&
            Array.isArray(result.body.keys) &&
            result.body.keys.length === 0,
          'Outside-cohort fixture must authorize the actor and deny key availability'
        );
        const denial = await call(web, path, webCookie, {
          method: 'PUT',
          data: { provider: 'google', apiKey: 'fixture-unissued-google-key' },
        });
        check(
          denial.status === 503 && denial.body?.error === 'byok_unavailable',
          'Outside-cohort workspace did not refuse the save before provider use'
        );
      });

      const attempted: Array<'google' | 'openai'> = [];
      let sessionId: string | undefined;
      let restoreCreditSource = false;
      const livePath = `/api/meet-live/${meeting}`;
      const localLive = (data: unknown) =>
        call(meet, livePath, meetCookie, { method: 'POST', data });
      const updateSettings = (data: unknown) =>
        call(meet, settingsPath, meetCookie, { method: 'PATCH', data });
      const cleanupFailures: string[] = [];
      try {
        for (const [provider, apiKey] of [
          ['google', google],
          ['openai', openai],
        ] as const) {
          await step(`${provider} product write-only save`, async () => {
            attempted.push(provider);
            const save = await call(web, keys, webCookie, {
              method: 'PUT',
              data: { provider, apiKey },
            });
            checkStatus(save.status, 201);
            const readback = await list();
            check(
              save.body?.last4 === apiKey.slice(-4) &&
                !save.text.includes(apiKey) &&
                !readback.text.includes(apiKey) &&
                readback.body?.keys?.some(
                  (row: { provider: string; status: string; last4: string }) =>
                    row.provider === provider &&
                    row.status === 'active' &&
                    row.last4 === apiKey.slice(-4)
                ),
              'Save and readback must expose only masked key metadata'
            );
          });
        }
        const updatedKey = await call(web, `${keys}/google`, webCookie, {
          method: 'PATCH',
          data: { allowPlatformFallback: false, enabledGroups: ['meet'] },
        });
        checkStatus(updatedKey.status, 200);

        await step('Meet workspace payer', async () => {
          const initial = await call(meet, settingsPath, meetCookie);
          check(
            initial.status === 200 &&
              initial.body?.workspaceKeyAvailable === true &&
              initial.body?.creditSource?.kind === 'host_workspace',
            'Use a fresh, disposable Meet room with the hosting workspace payer'
          );
          restoreCreditSource = true;
          const payer = await updateSettings({
            creditSource: { kind: 'workspace_key' },
          });
          check(
            payer.status === 200 &&
              payer.body?.creditSource?.kind === 'workspace_key',
            'Meet did not select the Google workspace key'
          );
        });

        const credential = await ledger.keyRevision();
        const ask = async (requestId: string) => {
          const answer = await call(
            meet,
            `${room}/assistant/personal`,
            meetCookie,
            {
              method: 'POST',
              data: {
                requestId,
                startedAt: Date.now(),
                question: 'Reply with the single word READY.',
                timezone: 'Asia/Ho_Chi_Minh',
                history: [],
              },
            }
          );
          checkStatus(answer.status, 200);
          check(
            typeof answer.body?.text === 'string' &&
              /\bready\b/iu.test(answer.body.text) &&
              !answer.body.providerWarning,
            'Meet private Mira did not return the expected answer'
          );
        };
        await step(
          'Meet workspace-key text with per-run settlement',
          async () => {
            const requestId = crypto.randomUUID();
            const started = new Date().toISOString();
            await ask(requestId);
            await ledger.verifyText(meeting, requestId, credential);
            const uses = await ledger.uses('meet_private_chat', started);
            check(
              uses.length > 0 &&
                uses.every(
                  (row) =>
                    row.secret_id === credential.id &&
                    row.value_rev === credential.revision
                ),
              'Text dispatch receipts do not match the saved credential revision'
            );
          }
        );
        await step(
          'Meet private Mira provider setup and revision receipt',
          async () => {
            const started = new Date().toISOString();
            const live = await localLive({
              action: 'start',
              mode: 'personal',
              timezone: 'Asia/Ho_Chi_Minh',
            });
            checkStatus(live.status, 200);
            if (
              typeof live.body?.sessionId === 'string' &&
              uuidPattern.test(live.body.sessionId)
            ) {
              sessionId = live.body.sessionId;
            }
            check(
              sessionId &&
                live.body?.ownerId === actor &&
                typeof live.body?.token === 'string',
              'Meet Live lease is missing or belongs to another actor'
            );
            const socket = await meetLiveSetup(meet, live.body.token);
            try {
              const uses = await ledger.uses('meet_live_private', started);
              check(
                uses.length === 1 &&
                  uses[0]?.secret_id === credential.id &&
                  uses[0]?.value_rev === credential.revision,
                'Live token mint lacks a unique receipt for the saved credential revision'
              );
            } finally {
              // Stop through the authenticated application endpoint before closing.
              try {
                checkStatus(
                  (await localLive({ action: 'stop', sessionId })).status,
                  200
                );
                sessionId = undefined;
              } finally {
                socket.close();
              }
            }
            check(
              (await ledger.liveReservations(started)).length === 0,
              'Workspace-key Live created a platform credit hold'
            );
          }
        );
        await step('Meet managed-credit control run', async () => {
          checkStatus(
            (await updateSettings({ creditSource: { kind: 'host_workspace' } }))
              .status,
            200
          );
          restoreCreditSource = false;
          const requestId = crypto.randomUUID();
          await ask(requestId);
          await ledger.verifyText(meeting, requestId, 'managed');
        });
      } finally {
        if (sessionId) {
          await step('stop local Meet Live lease', async () => {
            checkStatus(
              (await localLive({ action: 'stop', sessionId })).status,
              200
            );
          }).catch(() => cleanupFailures.push('Meet Live lease'));
        }
        if (restoreCreditSource) {
          await step('restore local Meet payer', async () => {
            checkStatus(
              (
                await updateSettings({
                  creditSource: { kind: 'host_workspace' },
                })
              ).status,
              200
            );
          }).catch(() => cleanupFailures.push('Meet payer'));
        }
        for (const provider of attempted) {
          await step(
            `${provider} product revoke and verify removal`,
            async () => {
              const removed = await call(
                web,
                `${keys}/${provider}`,
                webCookie,
                { method: 'DELETE' }
              );
              check(
                removed.status === 200 || removed.status === 404,
                'Provider revoke failed'
              );
              const readback = await list();
              check(
                readback.status === 200 &&
                  Array.isArray(readback.body?.keys) &&
                  !readback.body.keys.some(
                    (row: { provider: string }) => row.provider === provider
                  ),
                'Provider key remains after revoke'
              );
              const tested = await call(
                web,
                `${keys}/${provider}/test`,
                webCookie,
                { method: 'POST' }
              );
              checkStatus(tested.status, 404);
            }
          ).catch(() => cleanupFailures.push(`${provider} credential`));
        }
        check(
          !cleanupFailures.length,
          `Cleanup failed: ${cleanupFailures.join(', ')}`
        );
      }
    }, 120_000);
  }
);
