import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  stat,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EdufestDeps, runEdufestCommand } from './run';
import {
  clearSession,
  loadSession,
  markRevokePending,
  saveSession,
} from './targets';
import { type FakeAdmin, startFakeAdmin } from './test-fake-admin';

const ORGANISER = 'tok_organiser_0123456789abcdef0123456789abcdef';
const VISITOR = 'tok_visitor_00123456789abcdef0123456789abcdef';
const REASON = '--reason=spam wave from one booth';

let admin: FakeAdmin;
let home: string;
let out: string[];
let err: string[];

async function signIn(token: string, expiresAt = Date.now() + 3_600_000) {
  await saveSession(home, {
    baseUrl: admin.origin,
    expiresAt,
    token,
    user: { id: 'u' },
  });
}

function run(argv: string[], extra: EdufestDeps = {}) {
  return runEdufestCommand([...argv, '--target', 'local'], {
    env: { TTR_EDUFEST_HOME: home, EDUFEST_LOCAL_URL: admin.origin },
    fetch: globalThis.fetch,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    confirm: async () => undefined,
    ...extra,
  });
}

function lastJson() {
  return JSON.parse(out.at(-1) ?? 'null');
}

const refuseFixtureWrites: typeof globalThis.fetch = async (input, init) => {
  const path = new URL(String(input)).pathname;
  const isWindowWrite =
    path.endsWith('/voting-window') &&
    typeof init?.body === 'string' &&
    JSON.parse(init.body).op !== 'status';
  if (path.endsWith('/action') || isWindowWrite)
    return Response.json({ error: 'fixture_write_refused' }, { status: 400 });
  return globalThis.fetch(input, init);
};

beforeEach(async () => {
  admin = await startFakeAdmin();
  home = await mkdtemp(join(tmpdir(), 'ttr-edufest-'));
  out = [];
  err = [];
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
});
afterEach(() => admin.close());

describe('authorization', () => {
  it('keeps an unconfirmed revocation pending and retries it explicitly', async () => {
    await signIn(ORGANISER);
    const fetch = async () => Response.json({ ok: true });
    expect(await run(['logout'], { fetch })).toBe(1);
    expect(err.join('')).toMatch(/did not confirm revocation/u);
    expect(await loadSession(home, admin.origin)).toMatchObject({
      token: ORGANISER,
      revokePending: true,
    });
    expect(await run(['whoami'])).toBe(2);
    expect(await run(['logout', '--retry'])).toBe(0);
    expect(admin.state.tokens.get(ORGANISER)?.revoked).toBe(true);
    expect(await loadSession(home, admin.origin)).toBeUndefined();
  });

  it('discards the local token only when force-local is explicit', async () => {
    await signIn(ORGANISER);
    expect(await run(['logout', '--force-local'])).toBe(0);
    expect(admin.state.tokens.get(ORGANISER)?.revoked).toBeUndefined();
    expect(await loadSession(home, admin.origin)).toBeUndefined();
    expect(out.at(-1)).toMatch(/Server revocation was not confirmed/u);
  });

  it('writes private session files and refuses public files and symbolic links', async () => {
    await signIn(ORGANISER);
    const file = join(home, 'sessions.json');
    const first = await stat(file);
    expect(first.mode & 0o777).toBe(0o600);
    await signIn(ORGANISER);
    expect((await stat(file)).ino).not.toBe(first.ino);
    expect(await readdir(home)).toEqual(['sessions.json']);
    await chmod(file, 0o640);
    await expect(loadSession(home, admin.origin)).rejects.toThrow(/private/u);
    const linkHome = await mkdtemp(join(tmpdir(), 'ttr-edufest-link-'));
    await symlink(file, join(linkHome, 'sessions.json'));
    await expect(loadSession(linkHome, admin.origin)).rejects.toThrow(
      /symbolic link/u
    );
  });

  it('refuses a symlinked or writable parent before creating session state', async () => {
    const alias = join(home, 'alias');
    const destination = await mkdtemp(join(tmpdir(), 'ttr-edufest-real-'));
    await symlink(destination, alias);
    const session = {
      baseUrl: admin.origin,
      expiresAt: Date.now() + 60_000,
      token: ORGANISER,
    };
    await expect(saveSession(join(alias, 'nested'), session)).rejects.toThrow(
      /symbolic links/u
    );
    expect(await readdir(destination)).toEqual([]);
    await chmod(destination, 0o770);
    await expect(
      saveSession(join(destination, 'nested'), session)
    ).rejects.toThrow(/owner-controlled/u);
  });

  it('keeps a pending revocation when stale login and logout snapshots try to replace it', async () => {
    await signIn(ORGANISER);
    const original = (await loadSession(home, admin.origin))!;
    const pending = await markRevokePending(home, original);
    expect(pending.revision).not.toBe(original.revision);
    const attempts = await Promise.allSettled([
      saveSession(home, { ...original, token: VISITOR }, original),
      clearSession(home, original),
    ]);
    expect(attempts.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(await loadSession(home, admin.origin)).toEqual(pending);
  });

  it('refuses every command before login without contacting the server', async () => {
    expect(await run(['players', 'list'])).toBe(1);
    expect(err.join('')).toMatch(/Not signed in/u);
    expect(admin.calls).toHaveLength(0);
  });

  it('refuses a locally expired session', async () => {
    await signIn(ORGANISER, Date.now() - 1);
    expect(await run(['status'])).toBe(1);
    expect(err.join('')).toMatch(/expired/u);
  });

  it('refuses a session the server revoked or no longer recognises', async () => {
    await signIn(ORGANISER);
    admin.state.tokens.get(ORGANISER)!.revoked = true;
    expect(await run(['players', 'list', '--json'])).toBe(1);
    expect(err.join('')).toMatch(/expired or revoked/u);
  });

  it('refuses a signed-in account that is not an organiser', async () => {
    await signIn(VISITOR);
    expect(
      await run([
        'players',
        'ban',
        'g:alice',
        '--name',
        'Alice',
        REASON,
        '--yes',
      ])
    ).toBe(1);
    expect(err.join('')).toMatch(/not an EduFest organiser/u);
    expect(admin.state.removed.size).toBe(0);
  });

  it('logout revokes the server token and forgets it locally', async () => {
    await signIn(ORGANISER);
    expect(await run(['logout'])).toBe(0);
    expect(admin.state.tokens.get(ORGANISER)!.revoked).toBe(true);
    expect(await run(['players', 'list'])).toBe(1);
  });
});

describe('mutation guard', () => {
  beforeEach(() => signIn(ORGANISER));

  it('needs a reason on every change', async () => {
    expect(await run(['players', 'mute', 'g:bob'])).toBe(2);
    expect(err.join('')).toMatch(/--reason/u);
    expect(admin.calls).toHaveLength(0);
  });

  it('dry-run sends nothing and journals the plan', async () => {
    expect(
      await run([
        'players',
        'ban',
        'g:alice',
        '--name',
        'Alice',
        REASON,
        '--dry-run',
        '--json',
      ])
    ).toBe(0);
    expect(lastJson()).toMatchObject({
      dryRun: true,
      action: 'players.remove',
      params: { sid: 'g:alice', removed: true, confirmation: 'Alice' },
    });
    expect(admin.calls).toHaveLength(0);
    expect(await readFile(join(home, 'journal.jsonl'), 'utf8')).toMatch(
      /"outcome":"dry-run"/u
    );
  });

  it('destructive changes need --yes or a typed confirmation', async () => {
    expect(
      await run(['players', 'ban', 'g:alice', '--name', 'Alice', REASON])
    ).toBe(2);
    expect(admin.state.removed.size).toBe(0);
    expect(
      await run(['players', 'ban', 'g:alice', '--name', 'Alice', REASON], {
        confirm: async () => 'nope',
      })
    ).toBe(2);
    expect(admin.state.removed.size).toBe(0);
    expect(
      await run(['players', 'ban', 'g:alice', '--name', 'Alice', REASON], {
        confirm: async () => 'ban',
      })
    ).toBe(0);
    expect(admin.state.removed.has('g:alice')).toBe(true);
  });

  it('bans, sends the reason in the envelope, and unbans', async () => {
    expect(
      await run([
        'players',
        'ban',
        'g:alice',
        '--name',
        'Alice',
        REASON,
        '--yes',
        '--json',
      ])
    ).toBe(0);
    expect(admin.calls.at(-1)).toMatchObject({
      action: 'players.remove',
      actor: 'organiser-1',
      reason: 'spam wave from one booth',
    });
    expect(await run(['players', 'unban', 'g:alice', REASON])).toBe(0);
    expect(admin.state.removed.size).toBe(0);
  });

  it('a wrong confirmation name is refused by the server', async () => {
    expect(
      await run([
        'players',
        'ban',
        'g:alice',
        '--name',
        'Alicia',
        REASON,
        '--yes',
      ])
    ).toBe(1);
    expect(err.join('')).toMatch(/exact confirmation/u);
  });

  it('retrying with the same request id applies once', async () => {
    const id = '11111111-2222-4333-8444-555555555555';
    expect(
      await run(['votes', 'revoke', 'b01', REASON, '--yes', '--request-id', id])
    ).toBe(0);
    admin.state.votes.b01 = 7;
    expect(
      await run(['votes', 'revoke', 'b01', REASON, '--yes', '--request-id', id])
    ).toBe(0);
    expect(admin.state.votes.b01).toBe(7);
    expect(
      await run(['votes', 'revoke', 'b02', REASON, '--yes', '--request-id', id])
    ).toBe(1);
    expect(admin.state.votes.b02).toBe(4);
  });

  it('reusing a request id for different parameters is a conflict', async () => {
    const id = '11111111-2222-4333-8444-666666666666';
    expect(
      await run(['spam', 'reactions', 'off', REASON, '--request-id', id])
    ).toBe(0);
    expect(
      await run(['spam', 'reactions', 'on', REASON, '--request-id', id])
    ).toBe(1);
    expect(err.join('')).toMatch(/already used/u);
  });

  it('a flag never swallows the booth that follows it', async () => {
    expect(await run(['votes', 'revoke', '--yes', 'b01', REASON])).toBe(0);
    expect(admin.calls.at(-1)?.params).toMatchObject({
      booth: 'b01',
      confirmation: 'b01',
    });
  });

  it('production changes need --confirm-production', async () => {
    await saveSession(home, {
      baseUrl: 'https://ieeai.net',
      expiresAt: Date.now() + 60_000,
      token: ORGANISER,
    });
    const fetch = async () => Response.json({ actions: ['settings.update'] });
    const code = await runEdufestCommand(
      ['spam', 'reactions', 'off', REASON, '--target', 'production'],
      {
        env: { TTR_EDUFEST_HOME: home },
        stdout: () => {},
        stderr: (text) => err.push(text),
        fetch: fetch as typeof globalThis.fetch,
      }
    );
    expect(code).toBe(2);
    expect(err.join('')).toMatch(/--confirm-production/u);
  });
});

describe('read-only deployment', () => {
  beforeEach(async () => {
    await signIn(ORGANISER);
    admin.relayed.readOnly = true;
    admin.relayed.actions = admin.relayed.actions!.filter((name) =>
      [
        'health.read',
        'settings.read',
        'votes.status',
        'players.mix',
        'players.list',
        'ops.state',
        'votes.tally',
      ].includes(name)
    );
  });

  it('reads still work, including status', async () => {
    expect(await run(['status', '--json'])).toBe(0);
    expect(lastJson().anomalies).toEqual([]);
    expect(await run(['players', 'list', '--json'])).toBe(0);
  });

  it('a change exits 3 and points to the browser admin without sending it', async () => {
    const before = admin.calls.length;
    expect(await run(['spam', 'reactions', 'off', REASON])).toBe(3);
    expect(err.join('')).toMatch(/read-only.*browser/u);
    expect(admin.state.settings.reactions).toBe(true);
    expect(
      admin.calls
        .slice(before)
        .filter((call) => call.action === 'settings.update')
    ).toEqual([]);
  });

  it('a voting-window change refused by the server also exits 3', async () => {
    admin.relayed.actions?.push('voting-window.write');
    expect(await run(['votes', 'close', REASON, '--yes'])).toBe(3);
    expect(err.join('')).toMatch(/read-only.*browser/u);
    expect(admin.state.window.phase).toBe('open');
  });

  it('a dry run still previews the change', async () => {
    expect(
      await run(['spam', 'reactions', 'off', REASON, '--dry-run', '--json'])
    ).toBe(0);
    expect(lastJson()).toMatchObject({ dryRun: true });
  });
});

describe('event-day operations', () => {
  beforeEach(() => signIn(ORGANISER));

  it('status reads every service and reports no anomalies when healthy', async () => {
    expect(await run(['status', '--json'])).toBe(0);
    const status = lastJson();
    expect(status.health.data.shards.reachable).toBe(32);
    expect(status.anomalies).toEqual([]);
    expect(await run(['status'])).toBe(0);
    expect(out.at(-1)).toMatch(/no anomalies/u);
  });

  it('watch mode keeps polling at no less than the minimum interval', async () => {
    const sleeps: number[] = [];
    expect(
      await run(['status', '--watch', '--interval', '1', '--json'], {
        sleep: async (ms) => void sleeps.push(ms),
        keepWatching: (round) => round < 3,
      })
    ).toBe(0);
    expect(sleeps).toEqual([30_000, 30_000, 30_000]);
  });

  it('backs off on errors, honours Retry-After and rejects oversized intervals', async () => {
    const sleeps: number[] = [];
    let round = 0;
    const fetch = async () =>
      new Response('{}', {
        status: round === 0 ? 429 : 503,
        headers: round === 0 ? { 'retry-after': '90' } : undefined,
      });
    expect(
      await run(['status', '--watch'], {
        fetch,
        random: () => 0.5,
        sleep: async (ms) => {
          sleeps.push(ms);
          round++;
        },
        keepWatching: (attempt) => attempt < 3,
      })
    ).toBe(0);
    expect(sleeps).toEqual([90_000, 120_000, 240_000]);
    expect(
      await run(['status', '--watch', '--interval', '601'], { fetch })
    ).toBe(2);
  });

  it('projects player JSON and strips control characters from approved fields', async () => {
    const fetch = async () =>
      Response.json({
        internal: 'private marker',
        players: [
          {
            sid: 'g:1',
            name: 'A\u001b\u0007lice',
            token: 'secret marker',
            ip: '192.0.2.1',
          },
        ],
      });
    await signIn(ORGANISER);
    expect(await run(['players', 'list', '--json'], { fetch })).toBe(0);
    expect(lastJson()).toEqual({ players: [{ sid: 'g:1', name: 'Alice' }] });
  });

  it('uses the hall-close confirmation for settings set open=false', async () => {
    await signIn(ORGANISER);
    expect(await run(['settings', 'set', 'open=false', REASON])).toBe(2);
    expect(admin.state.settings.open).toBe(true);
    expect(
      await run(['settings', 'set', 'open=false', REASON], {
        confirm: async (prompt) => {
          expect(prompt).toContain('Type "close"');
          return 'close';
        },
      })
    ).toBe(0);
    expect(admin.state.settings.open).toBe(false);
  });

  it('blocks a confirmed mutation if revocation became pending during the prompt', async () => {
    expect(
      await run(['hall', 'close', REASON], {
        fetch: refuseFixtureWrites,
        confirm: async () => {
          const snapshot = (await loadSession(home, admin.origin))!;
          await markRevokePending(home, snapshot);
          return 'close';
        },
      })
    ).toBe(2);
    expect(admin.state.settings.open).toBe(true);
    expect(admin.calls).toHaveLength(0);
  });

  it('blocks a confirmed window write if its capability disappeared during the prompt', async () => {
    expect(
      await run(['votes', 'close', REASON], {
        fetch: refuseFixtureWrites,
        confirm: async () => {
          admin.relayed.actions = admin.relayed.actions?.filter(
            (action) => action !== 'voting-window.write'
          );
          return 'close';
        },
      })
    ).toBe(3);
    expect(admin.windowWrites).toHaveLength(0);
  });

  it('emits no credential fields for a screen rotation', async () => {
    const fetch = async () =>
      Response.json({
        actions: ['screens.rotate'],
        key: 'private screen key',
        url: 'private url',
        id: 'private id',
      });
    await signIn(ORGANISER);
    expect(
      await run(['screens', 'rotate', 'screen1', REASON, '--yes', '--json'], {
        fetch,
      })
    ).toBe(0);
    expect(lastJson()).toEqual({
      applied: true,
      action: 'screens.rotate',
      requestId: expect.any(String),
    });
  });

  it('watch mode stops and asks for login when the session ends', async () => {
    const code = await run(['status', '--watch', '--json'], {
      sleep: async () => void admin.state.tokens.delete(ORGANISER),
      keepWatching: (round) => round < 5,
    });
    expect(code).toBe(1);
    expect(out).toHaveLength(1);
    expect(err.join('')).toMatch(/session ended .*ttr edufest login/u);
  });

  it('closes the voting window against its current revision', async () => {
    expect(await run(['votes', 'close', REASON, '--yes', '--json'])).toBe(0);
    expect(admin.state.window).toMatchObject({ phase: 'closed', revision: 4 });
    expect(await run(['votes', 'open', REASON])).toBe(0);
    expect(admin.state.window.phase).toBe('open');
    expect(await run(['votes', 'extend', '--until', '+30', REASON])).toBe(0);
  });

  it('a stale window revision is refused instead of overwriting', async () => {
    expect(
      await run(['votes', 'close', REASON, '--yes', '--revision', '1'])
    ).toBe(1);
    expect(admin.state.window.phase).toBe('open');
  });

  it('commands the relay does not serve exit 3 without sending', async () => {
    admin.relayed.actions = admin.relayed.actions!.filter(
      (name) => name !== 'net.block'
    );
    expect(
      await run([
        'net',
        'block',
        '203.0.113.0/24',
        '--minutes',
        '30',
        REASON,
        '--yes',
      ])
    ).toBe(3);
    expect(admin.calls).toHaveLength(0);
  });

  it('newer actions run as soon as the relay lists them', async () => {
    expect(
      await run([
        'net',
        'block',
        '203.0.113.0/24',
        '--minutes',
        '30',
        REASON,
        '--yes',
      ])
    ).toBe(0);
    expect(admin.state.ops.blockedNets[0]).toMatchObject({
      net: '203.0.113.0/24',
      reason: 'spam wave from one booth',
    });
    expect(await run(['ops', 'lockdown', 'readonly', REASON, '--yes'])).toBe(0);
    expect(await run(['ops', 'kill', 'reactions', 'on', REASON])).toBe(0);
    expect(admin.state.ops).toMatchObject({
      lockdown: 'readonly',
      kills: { reactions: true },
    });
  });

  it('an older relay without an action list refuses server-pending commands', async () => {
    admin.relayed.actions = undefined;
    expect(await run(['ops', 'state'])).toBe(3);
  });

  it('sends no mutation when whoami omits actions or includes malformed entries', async () => {
    for (const actions of [
      undefined,
      ['settings.update', 'voting-window.write', 5],
    ]) {
      const requests: string[] = [];
      const fetch: typeof globalThis.fetch = async (input) => {
        requests.push(new URL(String(input)).pathname);
        return Response.json({ actions });
      };
      expect(await run(['spam', 'reactions', 'off', REASON], { fetch })).toBe(
        3
      );
      expect(await run(['votes', 'close', REASON, '--yes'], { fetch })).toBe(3);
      expect(requests).toEqual([
        '/admin/api/cli/whoami',
        '/admin/api/cli/whoami',
      ]);
    }
  });

  it('does not follow a symbolic link in the voting-window intent directory', async () => {
    const destination = await mkdtemp(join(tmpdir(), 'ttr-edufest-intent-'));
    await symlink(destination, join(home, 'window-intents'));
    expect(await run(['votes', 'close', REASON, '--yes'])).toBe(1);
    expect(admin.windowWrites).toHaveLength(0);
    expect(await readdir(destination)).toEqual([]);
  });

  it('retries incident end without recording another closing event or closing a new incident', async () => {
    expect(await run(['incident', 'start', 'event', 'issue'])).toBe(0);
    const first = lastJson().incident;
    expect(await run(['incident', 'end', 'settled'])).toBe(0);
    expect(await run(['incident', 'end', 'retry'])).toBe(0);
    expect(lastJson().incident).toBe(first);
    expect(await run(['incident', 'start', 'next', 'issue'])).toBe(0);
    const next = lastJson().incident;
    expect(await run(['incident', 'end', '--id', first])).toBe(0);
    expect(await run(['incident', 'note', 'still', 'open'])).toBe(0);
    expect(lastJson().incident).toBe(next);
    expect(await run(['incident', 'export', '--id', first])).toBe(0);
    expect(out.at(-1)?.match(/end:/gu)).toHaveLength(1);
  });

  it('incident export folds the journal into the timeline', async () => {
    expect(
      await run(['incident', 'start', 'reaction', 'spam', 'in', 'room', '3'])
    ).toBe(0);
    expect(await run(['spam', 'reactions', 'off', REASON])).toBe(0);
    expect(await run(['incident', 'note', 'reactions', 'quiet', 'again'])).toBe(
      0
    );
    expect(await run(['incident', 'end', 'resolved'])).toBe(0);
    const id = JSON.parse(out.at(-1)!).incident as string;
    expect(await run(['incident', 'export', '--id', id])).toBe(0);
    const timeline = out.at(-1)!;
    expect(timeline).toMatch(/start: reaction spam in room 3/u);
    expect(timeline).toMatch(/applied settings.update/u);
    expect(timeline).toMatch(/end: resolved/u);
  });

  it('unknown commands and flags are usage errors', async () => {
    expect(await run(['players', 'explode'])).toBe(2);
    expect(await run(['players', 'list', '--force'])).toBe(2);
  });
});
