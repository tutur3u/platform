import { describe, it } from 'vitest';
import {
  check,
  keyDirectory,
  readKey,
  readPrivateFile,
  step,
} from './byok-live-fixtures';

const webUrl = process.env.BYOK_LIVE_WEB_URL;
const meetUrl = process.env.BYOK_LIVE_MEET_URL;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function loopback(raw: string | undefined) {
  const url = raw ? URL.parse(raw) : null;
  check(
    url &&
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      ['127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    'BYOK app verification requires an isolated loopback deployment'
  );
  return url.href.replace(/\/$/u, '');
}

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

function creditUsage(body: Record<string, unknown>) {
  const { dailyUsed, periodStart, remaining, totalUsed } = body;
  check(
    typeof totalUsed === 'number' &&
      Number.isFinite(totalUsed) &&
      typeof dailyUsed === 'number' &&
      Number.isFinite(dailyUsed) &&
      typeof remaining === 'number' &&
      Number.isFinite(remaining) &&
      typeof periodStart === 'string',
    'Could not read authenticated credit usage'
  );
  return JSON.stringify({ dailyUsed, periodStart, remaining, totalUsed });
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
          webCookieFile &&
          meetCookieFile,
        'Exact app SHA, workspace, meeting, and both cookie files are required'
      );
      const webCookie = await readPrivateFile(webCookieFile, 16_384);
      const meetCookie = await readPrivateFile(meetCookieFile, 16_384);
      check(webCookie && meetCookie, 'Both local QA sessions are required');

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

      const attempted: Array<'google' | 'openai'> = [];
      let sessionId: string | undefined;
      let restoreCreditSource = false;
      const livePath = `/api/meet-live/${meeting}`;
      const localLive = (data: unknown) =>
        call(meet, livePath, meetCookie, { method: 'POST', data });
      const updateSettings = (data: unknown) =>
        call(meet, settingsPath, meetCookie, { method: 'PATCH', data });
      const credits = () =>
        call(
          web,
          `${wsApi}/ai/credits?proof=${crypto.randomUUID()}`,
          webCookie
        );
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

        const before = creditUsage((await credits()).body);
        await step('Meet private Mira text generation', async () => {
          const answer = await call(
            meet,
            `${room}/assistant/personal`,
            meetCookie,
            {
              method: 'POST',
              data: {
                requestId: crypto.randomUUID(),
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
            'Meet private Mira did not return the expected workspace-key answer'
          );
        });
        await step('Meet private Mira Live lease', async () => {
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
            sessionId && typeof live.body?.token === 'string',
            'Meet Live lease is missing'
          );
          checkStatus(
            (await localLive({ action: 'stop', sessionId })).status,
            200
          );
          sessionId = undefined;
        });
        await step('Meet platform credit usage unchanged', async () => {
          const after = await credits();
          checkStatus(after.status, 200);
          check(
            creditUsage(after.body) === before,
            'BYOK changed platform credit usage'
          );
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
