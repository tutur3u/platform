import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { WebFor } from '../src/main/account-web.ts';
import type { Identity } from '../src/main/identity.ts';
import { KnownAnswer } from '../src/main/known-answer.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { deployments } from '../src/main/team/deployments.ts';
import type { TeamScreen } from '../src/main/team/screen.ts';
import { Team, teamTable } from '../src/main/team/team.ts';
import type { Deployments } from '../src/shared/team/deployments.ts';
import type { TeamAnswer } from '../src/shared/team/screens.ts';

export const FIRST = { go: 'first', status: null, place: null };
export const NO = { ok: false, why: 'not-allowed' };
export const LATER = { ok: true, value: { state: 'later' } };

/** An invented deployment, with everything that the server could send along. */
export const row = (more: object = {}) => ({
  id: 'example:SECRET-ID',
  source: 'example',
  app: 'example-mail',
  environment: 'production',
  kind: 'deploy',
  status: 'ready',
  current: true,
  sha: 'SECRET-SHA',
  branch: 'SECRET-BRANCH',
  commitMessage: 'fix(mail): send the example again\n\nSECRET-BODY',
  author: { login: 'example-person', avatarUrl: 'https://SECRET-PICTURE' },
  createdAt: 1_798_000_000_000,
  triggeredAt: null,
  startedAt: null,
  finishedAt: 1_798_000_065_000,
  durationMs: 65_000,
  confirmedLiveAt: null,
  wait: { reason: 'SECRET-WAIT' },
  versionId: 'SECRET-VERSION',
  runId: 1,
  runUrl: 'https://SECRET-RUN',
  url: 'https://SECRET-URL',
  redeployOf: null,
  rollbackTarget: { id: 'SECRET-TARGET' },
  failureReason: 'SECRET-REASON',
  receipts: { plan: { url: 'https://SECRET-RECEIPT' } },
  ...more,
});
export const feed = (rows: unknown[] = [row()], more: object = {}) => ({
  generatedAt: 'SECRET-TIME',
  sources: { one: 'ok', two: 'ok' },
  sourceErrors: { one: 'SECRET-ERROR' },
  rows,
  matched: rows.length,
  nextCursor: null,
  ...more,
});
export const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export const soon = async () => {
  for (let turn = 0; turn < 8; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

/** The team part with an invented server, account and clock. */
export function start(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'team-'));
  const path = join(folder, 'team.json');
  const asked: { url: URL; init: RequestInit }[] = [];
  const now = {
    person: 'anna' as string | null,
    isOffline: false,
    clock: 1_000_000,
    waited: [] as number[],
    left: 0,
    changes: 0,
    opened: [] as string[],
    answer: (): Response | Promise<Response> => json(feed()),
    clicked: true,
  };
  const who = (): Identity | null =>
    now.person ? { person: now.person, session: '1' } : null;
  const make = (
    screens: readonly TeamScreen[] = [deployments],
    webFor?: WebFor
  ) =>
    new Team(
      {
        webFor:
          webFor ??
          (() =>
            ({
              fetch: async (url: unknown, init?: RequestInit) => {
                asked.push({ url: new URL(String(url)), init: init ?? {} });
                return now.answer();
              },
            }) as never),
        person: async () => who(),
        known: new KnownAnswer(path, (saved) =>
          typeof saved === 'boolean' ? saved : null
        ),
        isOffline: () => now.isOffline,
        changed: () => void (now.changes += 1),
        leave: () => void (now.left += 1),
        open: (screen) => void now.opened.push(screen),
        clock: () => now.clock,
        async wait(ms) {
          now.waited.push(ms);
          now.clock += ms;
        },
      },
      screens
    );
  const team = make();
  t.after(() => {
    team.close();
    setLocked(false);
    rmSync(folder, { recursive: true });
  });
  team.belongsTo(now.person);
  const calls = createOwnCalls([teamTable(team)], () => true);
  const page = { project: null, isCurrent: () => true };
  const ask = (name: string, value: unknown = {}) =>
    calls(name, value, { wasClicked: () => now.clicked, page });
  const show = async (value: unknown = FIRST) => {
    const answer = await ask('team.deployments', value);
    assert.ok(answer.ok);
    return answer.value as TeamAnswer<Deployments>;
  };
  const list = async (value: unknown = FIRST) => {
    const answer = await show(value);
    assert.equal(answer.state, 'shown');
    return (answer as { value: Deployments }).value;
  };
  return { path, asked, now, team, make, ask, show, list };
}
