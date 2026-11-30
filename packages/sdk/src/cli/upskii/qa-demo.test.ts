import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../args';
import { runUpskiiQaCommand } from '../qa-upskii';
import {
  demoOperator,
  ensureVerifiedPrivateDir,
  hostOperatorSalt,
} from './qa-demo';

const now = Date.parse('2026-11-28T09:00:00Z');
const password = 'disposable-password';
const token = 'fixture-session-token';
const bearer = 'fixture-provisioner-bearer';
const otherBearer = 'fixture-other-operator-bearer';
const classId = 'd61dcba5-58af-4801-ad23-a2848522ae9b';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map(async (directory) => {
      await chmod(directory, 0o700).catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
    })
  );
});

async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'ttr-upskii-demo-'));
  directories.push(directory);
  return directory;
}

const hex = (value: string, length: number) =>
  createHash('sha256')
    .update(value.toLowerCase())
    .digest('hex')
    .slice(0, length);

/** An in-memory Upskii provisioner and session endpoint. */
function fakeUpskii() {
  const identities = new Map<
    string,
    {
      email: string;
      runLabel: string;
      banned: boolean;
      revoked: boolean;
      classId?: string;
      provisionerIdentity?: boolean;
    }
  >();
  const deletes: string[] = [];
  const expiresAt = new Date(now + 14400_000).toISOString();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url, options) => {
      const target = new URL(String(url));
      if (target.hostname === 'admin.upskii.com') {
        const id = target.pathname.split('/').at(-1) ?? '';
        if (options?.method === 'POST') {
          const { requestId, role, teacherId } = JSON.parse(
            String(options.body)
          );
          if (identities.has(id))
            return Response.json({
              userId: id,
              outcome: 'class-ready',
              classId,
            });
          // The provisioner stamps the teacher's cohort on its learners.
          const runLabel = 'class-demo-' + hex(teacherId ?? requestId, 20);
          const email =
            role === 'teacher'
              ? 'qa-fleet+' + runLabel + '-teacher@tuturuuu.com'
              : 'qa-fleet+' +
                runLabel +
                '-' +
                hex(requestId, 12) +
                '-student@tuturuuu.com';
          identities.set(requestId, {
            email,
            runLabel,
            banned: false,
            revoked: false,
          });
          return Response.json(
            {
              userId: requestId,
              createdByRequestId: requestId,
              outcome: 'created',
              isTest: true,
              user: {
                userId: requestId,
                email,
                role,
                runLabel,
                expiresAt,
                password,
              },
            },
            { status: 201 }
          );
        }
        const user = identities.get(id);
        if (!user) return new Response(null, { status: 404 });
        if (options?.method === 'DELETE') {
          deletes.push(id);
          user.revoked = true;
          return Response.json({ userId: id, outcome: 'disabled' });
        }
        return Response.json({
          userId: id,
          createdByRequestId: id,
          isTest: user.provisionerIdentity ?? true,
          ...(user.classId ? { classId: user.classId } : {}),
          identity: { email: user.email, expiresAt },
          user: {
            userId: id,
            email: user.email,
            role: user.email.endsWith('-teacher@tuturuuu.com')
              ? 'teacher'
              : 'student',
            runLabel: user.runLabel,
            expiresAt,
          },
          state: {
            disabled: user.banned || user.revoked,
            revoked: user.revoked,
          },
        });
      }
      if (target.pathname === '/api/auth/password') {
        const email = new URLSearchParams(String(options?.body)).get('email');
        const id = [...identities].find(([, user]) => user.email === email);
        return new Response(null, {
          status: 303,
          headers: {
            'set-cookie': `upskii.session_token=${token}-${id?.[0]}; Domain=.upskii.com; Path=/; Secure; HttpOnly`,
          },
        });
      }
      const id =
        new Headers(options?.headers).get('cookie')?.split(token + '-')[1] ??
        '';
      const user = identities.get(id);
      // A moderation ban alone still serves the session in this fixture,
      // so only the revocation DELETE makes the session read back as null.
      return Response.json(
        !user || user.revoked ? null : { user: { id, email: user.email } }
      );
    });
  return { fetch, identities, deletes };
}

function harness(key = bearer, server = fakeUpskii()) {
  const write = vi.fn();
  const deps = {
    fetch: server.fetch,
    write,
    now: () => now,
    readBearer: async () => key,
    operatorSalt: async () => 'f'.repeat(64),
  };
  const run = (action: string, flags: Record<string, string | true>) =>
    runUpskiiQaCommand({ flags, positionals: ['upskii', action] }, deps);
  const output = (index = -1) => JSON.parse(write.mock.calls.at(index)?.[0]);
  return { ...server, deps, write, run, output };
}

describe('ttr qa upskii revoke', () => {
  it('always sends the permanent DELETE, even for a banned account that reads as disabled', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir } = h.output();
    for (const user of h.identities.values()) user.banned = true;

    await h.run('revoke', { 'run-dir': runDir, yes: true });

    expect(h.deletes).toHaveLength(2);
    expect(h.output().users).toEqual([
      expect.objectContaining({ disabled: true, sessionRefused: true }),
      expect.objectContaining({ disabled: true, sessionRefused: true }),
    ]);
    // Revoking again stays idempotent and re-verifies refusal.
    await h.run('revoke', { 'run-dir': runDir, yes: true });
    expect(h.deletes).toHaveLength(4);
  });

  it('revokes every account when one storage file is missing, then reports the run incomplete', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir } = h.output();
    await rm(join(runDir, 'teacher.storage-state.json'));

    await expect(
      h.run('revoke', { 'run-dir': runDir, yes: true })
    ).rejects.toThrow(/operation incomplete/u);

    expect(h.deletes).toHaveLength(2);
    expect(h.output().users).toEqual([
      expect.objectContaining({
        role: 'teacher',
        disabled: true,
        sessionRefused: null,
      }),
      expect.objectContaining({
        role: 'student',
        disabled: true,
        sessionRefused: true,
      }),
    ]);
    expect(JSON.stringify(h.write.mock.calls)).not.toContain(token);
  });

  it('refuses to revoke an identity whose readback does not match the run', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir, users } = h.output();
    h.identities.get(users[0].userId)!.email =
      'qa-fleet+class-demo-00000000000000000000-teacher@tuturuuu.com';

    await expect(
      h.run('revoke', { 'run-dir': runDir, yes: true })
    ).rejects.toThrow(/operation incomplete/u);
    expect(h.deletes).toEqual([users[1].userId]);
    expect(
      h.output().users.map((user: { lookup: string }) => user.lookup)
    ).toEqual(['mismatch', 'matched']);
  });

  it('never deletes an account the server places in another run’s cohort', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const own = h.output();
    await h.run('provision', { 'out-dir': out, yes: true });
    const other = h.output();
    // Mixed metadata: this run's teacher with another run's valid learner.
    const metadataPath = join(own.runDir, 'metadata.json');
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    await writeFile(
      metadataPath,
      JSON.stringify({ ...metadata, student: other.users[1].userId }) + '\n'
    );

    await expect(
      h.run('revoke', { 'run-dir': own.runDir, yes: true })
    ).rejects.toThrow(/operation incomplete/u);
    expect(h.deletes).toEqual([own.users[0].userId]);
    expect(h.identities.get(other.users[1].userId)?.revoked).toBe(false);
    expect(
      h.output().users.map((user: { lookup: string }) => user.lookup)
    ).toEqual(['matched', 'mismatch']);
  });

  it('never deletes an account whose server run label is not this run’s cohort', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir, users } = h.output();
    h.identities.get(users[1].userId)!.runLabel =
      'class-demo-00000000000000000000';

    await expect(
      h.run('revoke', { 'run-dir': runDir, yes: true })
    ).rejects.toThrow(/operation incomplete/u);
    expect(h.deletes).toEqual([users[0].userId]);
  });

  /** Rewrites a learner to the label and address issued before cohorts. */
  function makeLegacyLearner(
    h: ReturnType<typeof harness>,
    studentId: string,
    labelSource = studentId,
    emailSource = studentId
  ) {
    const legacy = (id: string) =>
      'class-demo-' +
      createHash('sha256').update(id).digest('hex').slice(0, 20);
    const user = h.identities.get(studentId)!;
    user.runLabel = legacy(labelSource);
    user.email = 'qa-fleet+' + legacy(emailSource) + '-student@tuturuuu.com';
  }

  it.each([undefined, '21b3c8e7-64ed-4e34-b41d-c2bf5cafa22c'])(
    'requires the server to attest the legacy learner’s class association (%s)',
    async (learnerClassId) => {
      const out = await scratch();
      const h = harness();
      await h.run('provision', { 'out-dir': out, yes: true });
      const { runDir, users } = h.output();
      makeLegacyLearner(h, users[1].userId);
      h.identities.get(users[0].userId)!.classId = classId;
      if (learnerClassId)
        h.identities.get(users[1].userId)!.classId = learnerClassId;

      await expect(
        h.run('revoke', { 'run-dir': runDir, yes: true })
      ).rejects.toThrow(/operation incomplete/u);
      expect(h.deletes).toEqual([users[0].userId]);
      expect(h.output().users[1]).toMatchObject({
        legacy: true,
        disabled: false,
        sessionRefused: null,
      });
    }
  );

  it('revokes a legacy learner and verifies its session refusal when both server records identify the same class', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir, users } = h.output();
    makeLegacyLearner(h, users[1].userId);
    for (const user of h.identities.values()) user.classId = classId;

    await h.run('revoke', { 'run-dir': runDir, yes: true });

    expect(h.deletes).toEqual([users[0].userId, users[1].userId]);
    expect(h.output().users).toEqual([
      expect.not.objectContaining({ legacy: true }),
      expect.objectContaining({
        role: 'student',
        lookup: 'matched',
        legacy: true,
        disabled: true,
        sessionRefused: true,
      }),
    ]);
  });

  it('revokes only the explicitly confirmed legacy account after provisioner verification', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { users } = h.output();
    const teacherId = users[0].userId as string;
    const studentId = users[1].userId as string;
    const account = h.identities.get(studentId)!;
    const targeted = (confirm: string) =>
      runUpskiiQaCommand(
        parseArgs([
          'upskii',
          'revoke-legacy-account',
          '--user-id',
          studentId,
          '--confirm',
          confirm,
        ]),
        h.deps
      );

    makeLegacyLearner(h, studentId);
    await expect(
      h.run('revoke-legacy-account', { 'user-id': studentId })
    ).rejects.toThrow(/confirm/u);
    await expect(targeted(teacherId)).rejects.toThrow(/confirm/u);
    account.provisionerIdentity = false;
    await expect(targeted(studentId)).rejects.toThrow(/verify/u);
    expect(h.deletes).toEqual([]);

    account.provisionerIdentity = true;
    await targeted(studentId);
    expect(h.deletes).toEqual([studentId]);
    expect(h.output()).toMatchObject({
      userId: studentId,
      outcome: 'disabled',
    });
  });

  it('lists a pre-cohort learner as legacy', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir, users } = h.output();
    makeLegacyLearner(h, users[1].userId);

    await h.run('list', { 'run-dir': runDir });

    expect(h.output().users[1]).toEqual(
      expect.objectContaining({ role: 'student', legacy: true })
    );
  });

  for (const [label, labelSource, emailSource] of [
    ['a legacy label from another learner', 'other', 'own'],
    ['a legacy address from another learner', 'own', 'other'],
  ] as const)
    it(`never deletes a pre-cohort learner with ${label}`, async () => {
      const out = await scratch();
      const h = harness();
      await h.run('provision', { 'out-dir': out, yes: true });
      const { runDir, users } = h.output();
      const otherId = '0b5f3c8e-7d1a-4f2b-9c6e-1a2b3c4d5e6f';
      const pick = (source: string) =>
        source === 'own' ? users[1].userId : otherId;
      makeLegacyLearner(
        h,
        users[1].userId,
        pick(labelSource),
        pick(emailSource)
      );

      await expect(
        h.run('revoke', { 'run-dir': runDir, yes: true })
      ).rejects.toThrow(/operation incomplete/u);
      expect(h.deletes).toEqual([users[0].userId]);
      expect(h.output().users[1]).toEqual(
        expect.objectContaining({ lookup: 'mismatch', disabled: false })
      );
    });

  it('never takes the legacy path for a teacher', async () => {
    const out = await scratch();
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir, users } = h.output();
    const label =
      'class-demo-' +
      createHash('sha256').update(users[0].userId).digest('hex').slice(0, 20);
    const teacher = h.identities.get(users[0].userId)!;
    teacher.runLabel = label;
    teacher.email = 'qa-fleet+' + label + '-student@tuturuuu.com';

    await expect(
      h.run('revoke', { 'run-dir': runDir, yes: true })
    ).rejects.toThrow(/operation incomplete/u);
    expect(h.deletes).toEqual([users[1].userId]);
  });

  for (const [failure, respond] of [
    [
      'a lookup transport failure',
      () => Promise.reject(new TypeError('offline')),
    ],
    ['a refused lookup', async () => new Response(null, { status: 503 })],
    [
      'a lookup that fails schema verification',
      async () => Response.json({ userId: 'someone-else', isTest: true }),
    ],
  ] as const) {
    it(`sends no DELETE after ${failure} and reports the account unverified`, async () => {
      const out = await scratch();
      const h = harness();
      await h.run('provision', { 'out-dir': out, yes: true });
      const { runDir, users } = h.output();
      const served = h.fetch.getMockImplementation()!;
      h.fetch.mockImplementation(async (url, options) => {
        const target = new URL(String(url));
        return target.hostname === 'admin.upskii.com' &&
          target.pathname.endsWith('/' + users[0].userId) &&
          (options?.method ?? 'GET') === 'GET'
          ? respond()
          : served(url, options);
      });

      await expect(
        h.run('revoke', { 'run-dir': runDir, yes: true })
      ).rejects.toThrow(/operation incomplete/u);

      expect(h.deletes).toEqual([users[1].userId]);
      expect(h.output().users).toEqual([
        expect.objectContaining({
          role: 'teacher',
          lookup: 'unverified',
          disabled: false,
          sessionRefused: null,
        }),
        expect.objectContaining({
          role: 'student',
          lookup: 'matched',
          disabled: true,
          sessionRefused: true,
        }),
      ]);
    });
  }
});

describe('ttr qa upskii list', () => {
  it('lists only the current operator’s runs unless --all is passed', async () => {
    const out = await scratch();
    const server = fakeUpskii();
    const mine = harness(bearer, server);
    const theirs = harness(otherBearer, server);
    await mine.run('provision', { 'out-dir': out, yes: true });
    const own = mine.output().runDir;
    await theirs.run('provision', { 'out-dir': out, yes: true });
    const foreign = theirs.output().runDir;

    await mine.run('list', { 'out-dir': out });
    expect(mine.output()).toMatchObject({
      otherOperators: 1,
      unreadable: 0,
      runs: [expect.objectContaining({ runDir: own })],
    });
    expect(mine.output().runs).toHaveLength(1);

    await mine.run('list', { 'out-dir': out, all: true });
    expect(
      mine
        .output()
        .runs.map((run: { runDir: string }) => run.runDir)
        .sort()
    ).toEqual([own, foreign].sort());

    await expect(mine.run('list', { 'run-dir': foreign })).rejects.toThrow(
      /another operator/u
    );
    await mine.run('list', { 'run-dir': foreign, all: true });
    expect(mine.output().users).toHaveLength(2);
    expect(JSON.stringify(mine.write.mock.calls)).not.toContain(otherBearer);
  });

  it('requires exactly one of --run-dir or --out-dir', async () => {
    const h = harness();
    await expect(h.run('list', {})).rejects.toThrow(/provision/u);
    await expect(
      h.run('list', { 'run-dir': '/a', 'out-dir': '/b' })
    ).rejects.toThrow(/provision/u);
    expect(h.fetch).not.toHaveBeenCalled();
  });
});

describe('ttr qa upskii provision output directory', () => {
  it('creates a 0700 mkdtemp run directory under a verified parent', async () => {
    const out = join(await scratch(), 'nested', 'runs');
    const h = harness();
    await h.run('provision', { 'out-dir': out, yes: true });
    const { runDir } = h.output();
    expect(dirname(runDir)).toBe(await realpath(out));
    expect(basename(runDir)).toMatch(/^upskii-demo-/u);
    expect((await stat(runDir)).mode & 0o777).toBe(0o700);
    expect((await stat(out)).mode & 0o777).toBe(0o700);
  });

  it('refuses a symlinked output directory before creating anything', async () => {
    const base = await scratch();
    const real = join(base, 'real');
    await mkdir(real, { mode: 0o700 });
    const link = join(base, 'link');
    await symlink(real, link);
    const h = harness();
    await expect(
      h.run('provision', { 'out-dir': join(link, 'runs'), yes: true })
    ).rejects.toThrow(/symlink/u);
    expect(await readdir(real)).toEqual([]);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('refuses a group- or world-writable ancestor before creating anything', async () => {
    const base = await scratch();
    const shared = join(base, 'shared');
    await mkdir(shared, { mode: 0o700 });
    await chmod(shared, 0o777);
    await expect(
      ensureVerifiedPrivateDir(join(shared, 'a', 'b'))
    ).rejects.toThrow(/group\/world-writable/u);
    expect(await readdir(shared)).toEqual([]);
  });

  it('refuses when an ancestor is swapped after verification', async () => {
    const base = await scratch();
    const out = join(base, 'out');
    const anchor = await ensureVerifiedPrivateDir(out);
    await rename(out, join(base, 'moved'));
    await mkdir(out, { mode: 0o700 });
    const { assertVerifiedDirectory } = await import('./http');
    await expect(assertVerifiedDirectory(anchor)).rejects.toThrow(
      /identity changed/u
    );
  });
});

describe('ttr qa upskii operator fingerprint', () => {
  it('is an HMAC keyed by the host salt, never the bare credential hash', () => {
    const a = demoOperator(bearer, 'a'.repeat(64));
    const b = demoOperator(bearer, 'b'.repeat(64));
    expect(a.credential).toMatch(/^[a-f0-9]{32}$/u);
    expect(a.credential).not.toBe(b.credential);
    expect(a.credential).not.toContain(bearer);
    expect(
      createHash('sha256')
        .update('upskii-qa-demo-operator\0' + bearer)
        .digest('hex')
    ).not.toContain(a.credential);
  });

  it('creates one owner-only host salt and reuses it', async () => {
    const home = join(await scratch(), 'qa');
    const salt = await hostOperatorSalt(home);
    expect(salt).toMatch(/^[a-f0-9]{64}$/u);
    expect(await hostOperatorSalt(home)).toBe(salt);
    const file = join(home, 'qa-demo-operator.salt');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await chmod(file, 0o644);
    await expect(hostOperatorSalt(home)).rejects.toThrow();
  });
});
