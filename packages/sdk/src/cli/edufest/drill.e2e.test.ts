import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveSession } from './targets';
import { type FakeAdmin, startFakeAdmin } from './test-fake-admin';

/**
 * Event-day drill through the real `ttr` entry point in a child process,
 * against the contract fake of the ieeai-admin operations API on loopback.
 * Covers process wiring, exit codes, the on-disk session and journal, and the
 * authorization refusals an operator would actually see.
 */
const ENTRY = resolve(__dirname, '../index.ts');
const ORGANISER = 'tok_drill_organiser_0123456789abcdef0123456789';
const VISITOR = 'tok_drill_visitor_0123456789abcdef0123456789ab';
const REASON = '--reason=drill: reaction spam from one network';

let admin: FakeAdmin;
let home: string;

function ttr(args: string[], session = home) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(
    (done) => {
      execFile(
        'bun',
        [ENTRY, 'edufest', ...args, '--target', 'local'],
        {
          env: {
            ...process.env,
            TTR_EDUFEST_HOME: session,
            EDUFEST_LOCAL_URL: admin.origin,
            NO_COLOR: '1',
          },
          timeout: 30_000,
        },
        (error, stdout, stderr) => {
          const code =
            error && typeof (error as { code?: unknown }).code === 'number'
              ? (error as { code: number }).code
              : error
                ? 1
                : 0;
          done({ code, stdout, stderr });
        }
      );
    }
  );
}

beforeAll(async () => {
  admin = await startFakeAdmin();
  home = await mkdtemp(join(tmpdir(), 'ttr-edufest-drill-'));
  admin.state.tokens.set(ORGANISER, {
    id: 'organiser-1',
    organiser: true,
    expiresAt: Date.now() + 3_600_000,
  });
  admin.state.tokens.set(VISITOR, {
    id: 'visitor-1',
    organiser: false,
    expiresAt: Date.now() + 3_600_000,
  });
  await saveSession(home, {
    baseUrl: admin.origin,
    expiresAt: Date.now() + 3_600_000,
    token: ORGANISER,
  });
});
afterAll(() => admin.close());

describe('event-day drill through ttr', () => {
  it('refuses an operator with no session and a non-organiser session', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'ttr-edufest-none-'));
    const none = await ttr(['players', 'list'], empty);
    expect(none.code).toBe(1);
    expect(none.stderr).toMatch(/Not signed in/u);

    const visitorHome = await mkdtemp(join(tmpdir(), 'ttr-edufest-visitor-'));
    await saveSession(visitorHome, {
      baseUrl: admin.origin,
      expiresAt: Date.now() + 3_600_000,
      token: VISITOR,
    });
    const visitor = await ttr(
      ['spam', 'reactions', 'off', REASON],
      visitorHome
    );
    expect(visitor.code).toBe(1);
    expect(visitor.stderr).toMatch(/not an EduFest organiser/u);
    expect(admin.state.settings.reactions).toBe(true);
  }, 60_000);

  it('runs a spam incident from detection to export', async () => {
    const status = await ttr(['status', '--json']);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout).anomalies).toEqual([]);

    const started = await ttr([
      'incident',
      'start',
      'reaction',
      'spam',
      'drill',
    ]);
    expect(started.code).toBe(0);
    const incident = JSON.parse(started.stdout).incident as string;
    const found = await ttr(['players', 'find', 'ali', '--json']);
    expect(JSON.parse(found.stdout).players).toEqual([
      expect.objectContaining({ sid: 'g:alice' }),
    ]);

    expect((await ttr(['spam', 'quiet', 'on', REASON])).code).toBe(0);
    expect(admin.state.settings).toMatchObject({
      reactions: false,
      roomSwitch: false,
      requireCode: true,
    });

    const preview = await ttr([
      'players',
      'ban',
      'g:alice',
      '--name',
      'Alice',
      REASON,
      '--dry-run',
      '--json',
    ]);
    expect(JSON.parse(preview.stdout)).toMatchObject({
      dryRun: true,
      destructive: true,
    });
    expect(admin.state.removed.size).toBe(0);
    const refused = await ttr([
      'players',
      'ban',
      'g:alice',
      '--name',
      'Alice',
      REASON,
    ]);
    expect(refused.code).toBe(2);
    expect(
      (
        await ttr([
          'players',
          'ban',
          'g:alice',
          '--name',
          'Alice',
          REASON,
          '--yes',
        ])
      ).code
    ).toBe(0);
    expect(admin.state.removed.has('g:alice')).toBe(true);

    expect(
      (
        await ttr([
          'net',
          'block',
          '198.51.100.0/24',
          '--minutes',
          '60',
          REASON,
          '--yes',
        ])
      ).code
    ).toBe(0);
    expect((await ttr(['spam', 'quiet', 'off', REASON])).code).toBe(0);
    expect((await ttr(['incident', 'end', 'spam', 'contained'])).code).toBe(0);

    const exported = await ttr(['incident', 'export', '--id', incident]);
    expect(exported.code).toBe(0);
    for (const line of [
      /start: reaction spam drill/u,
      /dry-run players.remove/u,
      /applied players.remove/u,
      /applied net.block/u,
      /end: spam contained/u,
    ])
      expect(exported.stdout).toMatch(line);
  }, 120_000);

  it('handles the voting window end to end with revisions and idempotent retries', async () => {
    const window = await ttr(['votes', 'window', '--json']);
    expect(JSON.parse(window.stdout).effective.phase).toBe('open');
    const id = '22222222-3333-4444-8555-666666666666';
    expect(
      (await ttr(['votes', 'close', REASON, '--yes', '--request-id', id])).code
    ).toBe(0);
    expect(admin.state.window.phase).toBe('closed');
    const tally = await ttr(['votes', 'tally', '--json']);
    expect(JSON.parse(tally.stdout)).toMatchObject({ total: 14 });
    const usage = await ttr(['votes', 'revoke', 'booth-7', REASON, '--yes']);
    expect(usage.code).toBe(2);
  }, 120_000);

  it('replays the identical voting-window request after the server response is lost', async () => {
    const id = '6a4bb0ad-3ff7-4607-8257-cb7235ec35f0';
    const original = admin.state.window.revision;
    const args = [
      'votes',
      'extend',
      '--until',
      '+120',
      REASON,
      '--request-id',
      id,
      '--json',
    ];
    admin.loseNextWindowResponse();
    const first = await ttr(args);
    expect(first.code).toBe(1);
    expect(first.stderr).toContain(id);
    expect(admin.state.window.revision).toBe(original + 1);
    const retry = await ttr(args);
    expect(retry.code).toBe(0);
    expect(admin.state.window.revision).toBe(original + 1);
    const [before, after] = admin.windowWrites.slice(-2);
    expect(after).toBe(before);
    expect(JSON.parse(after!)).toMatchObject({
      requestId: id,
      revision: original,
    });
  }, 120_000);
});
