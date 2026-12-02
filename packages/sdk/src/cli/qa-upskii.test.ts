import { createHash } from 'node:crypto';
import { mkdtemp, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { runUpskiiQaCommand } from './qa-upskii';

const now = Date.parse('2026-11-28T09:00:00Z');
const password = 'disposable-password';
const token = 'fixture-session-token';
const bearer = 'fixture-provisioner-bearer';
const receiptId = 'b6220633-f736-43eb-b0e8-6b3445e5ccca';

async function readPrivateJson(path: string): Promise<unknown> {
  const handle = await open(path, 'r');
  try {
    expect((await handle.stat()).mode & 0o777).toBe(0o600);
    return JSON.parse(await handle.readFile('utf8'));
  } finally {
    await handle.close();
  }
}

// The operator salt lives in the QA home; keep it out of the real one.
let qaHomeDir = '';
const previousQaHome = process.env.TUTURUUU_QA_HOME;
beforeAll(async () => {
  qaHomeDir = await mkdtemp(join(tmpdir(), 'ttr-upskii-qa-home-'));
  process.env.TUTURUUU_QA_HOME = join(qaHomeDir, 'qa');
});
afterAll(async () => {
  if (previousQaHome === undefined) delete process.env.TUTURUUU_QA_HOME;
  else process.env.TUTURUUU_QA_HOME = previousQaHome;
  await rm(qaHomeDir, { recursive: true, force: true });
});

it.each([false, true])(
  'writes a private session artifact only after exact identity readback (mismatch=%s)',
  async (mismatch) => {
    const dir = await mkdtemp(join(tmpdir(), 'ttr-upskii-'));
    const out = join(dir, 'state.json');
    const ttl = mismatch ? undefined : '15m';
    const ttlSecondsExpected = ttl ? 900 : 7200;
    const expiresAt = new Date(now + ttlSecondsExpected * 1000).toISOString();
    let identity = { id: '', email: '' };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async (url, options) => {
        expect(options?.redirect).toBe('manual');
        if (String(url) === 'https://admin.upskii.com/api/admin/qa/users') {
          expect(new Headers(options?.headers).get('authorization')).toBe(
            'Bearer ' + bearer
          );
          const { requestId, runLabel, role, ttlSeconds } = JSON.parse(
            String(options?.body)
          );
          expect(ttlSeconds).toBe(ttlSecondsExpected);
          expect(role).toBe('teacher');
          identity = {
            id: requestId,
            email: 'qa-fleet+' + runLabel + '-teacher@tuturuuu.com',
          };
          return Response.json(
            {
              receiptId,
              userId: requestId,
              createdByRequestId: requestId,
              isTest: true,
              outcome: 'created',
              user: {
                userId: requestId,
                email: identity.email,
                runLabel,
                role,
                expiresAt,
                password,
              },
            },
            { status: 201 }
          );
        }
        expect(new Headers(options?.headers).has('authorization')).toBe(false);
        if (String(url) === 'https://upskii.com/api/auth/password') {
          expect(String(options?.body)).toContain('password=' + password);
          return new Response(null, {
            status: 303,
            headers: {
              'set-cookie':
                'upskii.session_token=' +
                token +
                '; Domain=.upskii.com; Path=/; Secure; HttpOnly; Max-Age=86400; SameSite=Lax',
            },
          });
        }
        expect(String(url)).toBe(
          'https://app.upskii.com/api/auth/get-session?disableCookieCache=true&disableRefresh=true'
        );
        expect(new Headers(options?.headers).get('cookie')).toBe(
          'upskii.session_token=' + token
        );
        return Response.json({
          user: mismatch
            ? { ...identity, email: 'other@example.com' }
            : identity,
        });
      });
    const write = vi.fn();
    try {
      const operation = runUpskiiQaCommand(
        {
          flags: {
            product: 'upskii',
            role: 'teacher',
            out,
            ...(ttl ? { ttl } : {}),
          },
          positionals: ['session'],
        },
        { fetch, write, now: () => now, readBearer: async () => bearer }
      );
      if (mismatch) {
        await expect(operation).rejects.toThrow(/Reconcile request/u);
        await expect(stat(out)).rejects.toThrow();
        expect(write).not.toHaveBeenCalled();
      } else {
        await operation;
        const receipt = JSON.parse(write.mock.calls[0]?.[0] ?? '');
        expect(receipt).toMatchObject({
          receiptId,
          userId: identity.id,
          path: out,
        });
        expect(await readPrivateJson(receipt.receiptPath)).toMatchObject({
          receiptId,
          userId: identity.id,
          phase: 'complete',
        });
        const handle = await open(out, 'r');
        try {
          expect((await handle.stat()).mode & 0o777).toBe(0o600);
          const state = JSON.parse(await handle.readFile('utf8'));
          expect(state.cookies[0]).toMatchObject({
            value: token,
            expires: Date.parse(expiresAt) / 1000,
            domain: '.upskii.com',
          });
        } finally {
          await handle.close();
        }
        for (const value of [token, bearer, password])
          expect(write.mock.calls[0]?.[0]).not.toContain(value);
      }
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
);

it('resolves the scope-bound production QA credential before issuing', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
    expect(new Headers(options?.headers).get('authorization')).toBe(
      'Bearer ' + bearer
    );
    return Response.json({ receiptId }, { status: 403 });
  });
  vi.stubEnv('TTR_UPSKII_QA_TOKEN_PROD', bearer);
  vi.stubEnv('UPSKII_QA_PROVISIONER_TOKEN', 'fixture-unscoped-credential');
  vi.stubGlobal('fetch', fetch);
  try {
    await expect(
      runUpskiiQaCommand({
        flags: { product: 'upskii', role: 'teacher' },
        positionals: ['account', 'issue'],
      })
    ).rejects.toThrow(/HTTP 403/u);
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

it('refuses a non-disposable role before reading the Keychain', async () => {
  const readBearer = vi.fn();
  await expect(
    runUpskiiQaCommand(
      {
        flags: { product: 'upskii', role: 'admin' },
        positionals: ['account', 'issue'],
      },
      { fetch: vi.fn(), write: vi.fn(), now: () => now, readBearer }
    )
  ).rejects.toThrow(/teacher and student/u);
  expect(readBearer).not.toHaveBeenCalled();
});

it('keeps an owner-only pending receipt before sending and records a denial without leaking its body', async () => {
  const existing = await readdir(join(qaHomeDir, 'qa'));
  let savedReceipt = '';
  let requestId = '';
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
    requestId = JSON.parse(String(options?.body)).requestId;
    const dirs = await readdir(join(qaHomeDir, 'qa'));
    const added = dirs.filter((dir) => !existing.includes(dir));
    expect(added).toHaveLength(1);
    savedReceipt = join(qaHomeDir, 'qa', added[0] ?? '', 'receipt.json');
    expect(await readPrivateJson(savedReceipt)).toMatchObject({
      requestId,
      userId: requestId,
      phase: 'pending',
    });
    return Response.json({ receiptId, error: bearer }, { status: 403 });
  });
  const write = vi.fn();
  await expect(
    runUpskiiQaCommand(
      {
        flags: { product: 'upskii', role: 'student' },
        positionals: ['account', 'issue'],
      },
      { fetch, write, now: () => now, readBearer: async () => bearer }
    )
  ).rejects.toThrow(
    new RegExp('HTTP 403.*' + receiptId + '.*Reconcile request', 'u')
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  const text = await readFile(savedReceipt, 'utf8');
  expect(text).not.toContain(bearer);
  expect(JSON.parse(text)).toMatchObject({
    requestId,
    receiptId,
    httpStatus: 403,
  });
});

it.each(['teacher', 'student'] as const)(
  'issues a %s account with a private credential and a redacted receipt',
  async (role) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
      const { requestId, runLabel } = JSON.parse(String(options?.body));
      return Response.json(
        {
          receiptId,
          createdByRequestId: requestId,
          userId: requestId,
          isTest: true,
          outcome: 'created',
          user: {
            userId: requestId,
            email: 'qa-fleet+' + runLabel + '-' + role + '@tuturuuu.com',
            runLabel,
            role,
            expiresAt: new Date(now + 3_600_000).toISOString(),
            password,
          },
        },
        { status: 201 }
      );
    });
    const write = vi.fn();
    await runUpskiiQaCommand(
      {
        flags: { product: 'upskii', role },
        positionals: ['account', 'issue'],
      },
      { fetch, write, now: () => now, readBearer: async () => bearer }
    );
    const output = write.mock.calls[0]?.[0] ?? '';
    expect(output).not.toContain(password);
    const result = JSON.parse(output);
    expect(result).toMatchObject({ role, receiptId });
    expect(await readPrivateJson(result.path)).toMatchObject({
      env: 'prod',
      password,
      role,
      userId: result.userId,
    });
    expect(await readFile(result.receiptPath, 'utf8')).not.toContain(password);
  }
);

it.each(['59s', '7201s'])(
  'rejects an out-of-bounds TTL %s before reading credentials',
  async (ttl) => {
    const readBearer = vi.fn();
    const fetch = vi.fn();
    await expect(
      runUpskiiQaCommand(
        {
          flags: { product: 'upskii', role: 'teacher', ttl },
          positionals: ['account', 'issue'],
        },
        { fetch, write: vi.fn(), now: () => now, readBearer }
      )
    ).rejects.toThrow(/60s and 7200s/u);
    expect(readBearer).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  }
);

it.each([false, true])(
  'requires confirmation before seeding a private class (confirmed=%s)',
  async (yes) => {
    const teacherId = crypto.randomUUID();
    const classId = crypto.randomUUID();
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      expect(String(input)).toBe(
        `https://admin.upskii.com/api/admin/qa/users/${teacherId}`
      );
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        requestId: expect.any(String),
      });
      return Response.json({
        outcome: 'class-ready',
        userId: teacherId,
        classId,
      });
    });
    const write = vi.fn();
    const readBearer = vi.fn(async () => bearer);
    const operation = runUpskiiQaCommand(
      {
        flags: { product: 'upskii', ...(yes ? { yes } : {}) },
        positionals: ['seed-class', teacherId],
      },
      { fetch, write, now: () => now, readBearer }
    );
    if (!yes) {
      await expect(operation).rejects.toThrow(/--yes/u);
      expect(readBearer).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      return;
    }

    await operation;
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(write.mock.calls[0]?.[0] ?? '')).toEqual({
      product: 'upskii',
      outcome: 'class-ready',
      userId: teacherId,
      classId,
    });
  }
);

it('provisions a private class cohort, lists it, and verifies session refusal on revoke', async () => {
  const out = await mkdtemp(join(tmpdir(), 'ttr-upskii-demo-'));
  const identities = new Map<
    string,
    { email: string; runLabel: string; disabled: boolean }
  >();
  const expiresAt = new Date(now + 14400_000).toISOString();
  let teacherId: string | undefined;
  let seeded = false;
  let staleSession = false;
  const classId = 'd61dcba5-58af-4801-ad23-a2848522ae9b';
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url, options) => {
      const target = new URL(String(url));
      const headers = new Headers(options?.headers);
      if (target.hostname === 'admin.upskii.com') {
        expect(headers.get('authorization')).toBe('Bearer ' + bearer);
        const id = target.pathname.split('/').at(-1);
        if (options?.method === 'POST') {
          const {
            requestId,
            purpose,
            role,
            ttlSeconds,
            teacherId: parent,
          } = JSON.parse(String(options.body));
          expect(purpose).toBe('demo');
          if (id === teacherId) {
            seeded = true;
            return Response.json({
              userId: teacherId,
              outcome: 'class-ready',
              classId,
            });
          }
          expect(ttlSeconds).toBe(14400);
          if (role === 'teacher') teacherId = requestId;
          else {
            expect(seeded).toBe(true);
            expect(parent).toBe(teacherId);
          }
          // Upskii stamps the teacher's cohort on the learner it issues.
          const hex = (value: string, length: number) =>
            createHash('sha256').update(value).digest('hex').slice(0, length);
          const runLabel = 'class-demo-' + hex(teacherId, 20);
          const email =
            role === 'teacher'
              ? 'qa-fleet+' + runLabel + '-teacher@tuturuuu.com'
              : 'qa-fleet+' +
                runLabel +
                '-' +
                hex(requestId, 12) +
                '-student@tuturuuu.com';
          identities.set(requestId, { email, runLabel, disabled: false });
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
        const user = identities.get(id ?? '');
        if (!user) throw new Error('Unexpected UUID');
        if (options?.method === 'DELETE') {
          user.disabled = true;
          return Response.json({ userId: id, outcome: 'disabled' });
        }
        return Response.json({
          userId: id,
          createdByRequestId: id,
          isTest: true,
          identity: { email: user.email, expiresAt },
          user: { userId: id, email: user.email, runLabel: user.runLabel },
          state: { disabled: user.disabled },
        });
      }
      expect(headers.has('authorization')).toBe(false);
      if (target.pathname === '/api/auth/password') {
        const fields = new URLSearchParams(String(options?.body));
        expect(fields.get('password')).toBe(password);
        const identity = [...identities].find(
          ([, user]) => user.email === fields.get('email')
        );
        expect(identity).toBeDefined();
        return new Response(null, {
          status: 303,
          headers: {
            'set-cookie': `upskii.session_token=${token}-${identity?.[0]}; Domain=.upskii.com; Path=/; Secure; HttpOnly`,
          },
        });
      }
      const id = headers.get('cookie')?.split(token + '-')[1] ?? '';
      const user = identities.get(id);
      if (!user) throw new Error('Unexpected session');
      return Response.json(
        user.disabled && !staleSession
          ? null
          : { user: { id, email: user.email } }
      );
    });
  const write = vi.fn();
  const deps = { fetch, write, now: () => now, readBearer: async () => bearer };
  try {
    await expect(
      runUpskiiQaCommand(
        {
          flags: { 'out-dir': out, yes: true, ttl: '25h' },
          positionals: ['upskii', 'provision'],
        },
        deps
      )
    ).rejects.toThrow(/TTL/u);
    expect(fetch).not.toHaveBeenCalled();
    await runUpskiiQaCommand(
      {
        flags: { 'out-dir': out, yes: true },
        positionals: ['upskii', 'provision'],
      },
      deps
    );
    const { runDir } = JSON.parse(write.mock.calls[0]?.[0]);
    for (const file of [
      'metadata.json',
      'teacher.storage-state.json',
      'student.storage-state.json',
    ]) {
      expect((await stat(join(runDir, file))).mode & 0o777).toBe(0o600);
    }
    await runUpskiiQaCommand(
      {
        flags: { 'run-dir': runDir },
        positionals: ['upskii', 'list'],
      },
      deps
    );
    expect(JSON.parse(write.mock.calls[1]?.[0]).users).toHaveLength(2);
    await runUpskiiQaCommand(
      {
        flags: { 'run-dir': runDir, yes: true },
        positionals: ['upskii', 'revoke'],
      },
      deps
    );
    expect(JSON.parse(write.mock.calls[2]?.[0]).users).toEqual([
      expect.objectContaining({ disabled: true, role: 'teacher' }),
      expect.objectContaining({ disabled: true, role: 'student' }),
    ]);
    staleSession = true;
    await expect(
      runUpskiiQaCommand(
        {
          flags: { 'run-dir': runDir, yes: true },
          positionals: ['upskii', 'revoke'],
        },
        deps
      )
    ).rejects.toThrow(/operation incomplete/u);
    expect(write).toHaveBeenCalledTimes(4);
    expect(JSON.parse(write.mock.calls[3]?.[0]).users).toEqual([
      expect.objectContaining({ disabled: true, sessionRefused: false }),
      expect.objectContaining({ disabled: true, sessionRefused: false }),
    ]);
    for (const secret of [bearer, token, password]) {
      expect(JSON.stringify(write.mock.calls)).not.toContain(secret);
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
