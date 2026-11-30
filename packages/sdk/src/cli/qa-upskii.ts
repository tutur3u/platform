import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { type ParsedArgs, getFlag } from './args';
import {
  ensurePrivateDirectory,
  qaHome,
  writePrivateFile,
} from './qa-users-secrets';
import { parseQaTtlSeconds } from './upskii/qa-bundle';
import {
  assertVerifiedDirectory,
  captureVerifiedDirectory,
  ensurePrivateDir,
  readPrivateJsonFile,
} from './upskii/http';
import { readUpskiiQaBearer } from './upskii/qa-credential';
import { createUpskiiQaClient } from './upskii/qa-client';

const app = 'https://app.upskii.com';
const provisioner = 'https://admin.upskii.com/api/admin/qa/users';
const passwordEndpoint = 'https://upskii.com/api/auth/password';
const sessionEndpoint =
  app + '/api/auth/get-session?disableCookieCache=true&disableRefresh=true';

const issuedIdentity = z.object({
  outcome: z.literal('created'),
  isTest: z.literal(true),
  createdByRequestId: z.uuid(),
  userId: z.uuid(),
  user: z.object({
    userId: z.uuid(),
    email: z.email(),
    role: z.enum(['teacher', 'student']),
    runLabel: z.string(),
    expiresAt: z.iso.datetime(),
    password: z.string().min(1),
  }),
});
const sessionIdentity = z.object({
  user: z.object({ id: z.uuid(), email: z.email() }),
});

interface UpskiiQaDeps {
  fetch: typeof fetch;
  readBearer: () => Promise<string | null>;
  write: (text: string) => void;
  now: () => number;
}

async function request(fetcher: typeof fetch, url: string, init: RequestInit) {
  return fetcher(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
}

async function browserState(
  deps: UpskiiQaDeps,
  user: z.infer<typeof issuedIdentity>['user']
) {
  const response = await request(deps.fetch, passwordEndpoint, {
    method: 'POST',
    headers: { origin: app, 'sec-fetch-site': 'same-site' },
    body: new URLSearchParams({
      email: user.email,
      password: user.password,
      intent: user.role,
      returnTo: app + '/',
    }),
  });
  await response.body?.cancel();
  if (response.status !== 303) throw new Error('Upskii QA sign-in refused.');

  const cookies = response.headers.getSetCookie().flatMap((header) => {
    const [pair = '', ...attrs] = header.split(';').map((part) => part.trim());
    const match =
      /^(?<name>(?:__Secure-)?upskii\.session_token)=(?<value>[^\s;,]+)$/u.exec(
        pair
      );
    if (!match?.groups) return [];
    const options = attrs.map((attr) => attr.toLowerCase());
    const domain = options.find((attr) => attr.startsWith('domain='));
    const path = options.find((attr) => attr.startsWith('path='));
    if (
      !options.includes('secure') ||
      !options.includes('httponly') ||
      (domain !== 'domain=.upskii.com' && domain !== 'domain=upskii.com') ||
      path !== 'path=/'
    )
      return [];
    const expiry = Math.floor(Date.parse(user.expiresAt) / 1000);
    const now = Math.floor(deps.now() / 1000);
    const maxAge = options.find((attr) => attr.startsWith('max-age='));
    const expires = options.find((attr) => attr.startsWith('expires='));
    const cookieExpiry = maxAge
      ? now + Number(maxAge.slice('max-age='.length))
      : expires
        ? Math.floor(Date.parse(expires.slice('expires='.length)) / 1000)
        : expiry;
    if (!Number.isFinite(cookieExpiry) || Math.min(expiry, cookieExpiry) <= now)
      return [];
    const sameSite = options.includes('samesite=strict')
      ? 'Strict'
      : options.includes('samesite=none')
        ? 'None'
        : 'Lax';
    return [
      {
        name: match.groups.name,
        value: match.groups.value,
        domain: '.upskii.com',
        path: '/',
        expires: Math.min(expiry, cookieExpiry),
        secure: true,
        httpOnly: true,
        sameSite,
      },
    ];
  });
  const [cookie] = cookies;
  if (cookies.length !== 1 || !cookie)
    throw new Error('Upskii QA session cookie was not issued.');

  const readback = await request(deps.fetch, sessionEndpoint, {
    headers: {
      cookie: cookie.name + '=' + cookie.value,
      accept: 'application/json',
    },
    cache: 'no-store',
  });
  if (readback.status !== 200) {
    await readback.body?.cancel();
    throw new Error('Upskii QA session verification failed.');
  }
  const parsed = sessionIdentity.safeParse(await readback.json());
  if (
    !parsed.success ||
    parsed.data.user.id !== user.userId ||
    parsed.data.user.email !== user.email
  ) {
    throw new Error('Upskii QA session identity mismatch.');
  }
  return { cookies, origins: [] };
}

async function requireQaBearer(deps: UpskiiQaDeps) {
  const bearer = await deps.readBearer();
  if (!bearer || !/^[!-~]+$/u.test(bearer)) {
    throw new Error(
      'Upskii QA requires a production QA provisioner credential. Configure the default prod profile with ttr external upskii auth login --mode qa --env prod --token-stdin --yes, or use the fleet macOS Keychain entry.'
    );
  }
  return bearer;
}

export const upskiiDemoHelp = [
  'ttr qa upskii provision --out-dir <dir> [--ttl 4h] --yes',
  'ttr qa upskii list --run-dir <dir>',
  'ttr qa upskii revoke --run-dir <dir> --yes',
  'Issues a private class with a teacher and learner. TTL range: 60s–24h.',
].join('\n');

const demoRun = z.object({
  teacher: z.uuid(),
  student: z.uuid(),
});
const demoStorage = z.object({
  cookies: z.tuple([
    z.object({
      name: z.enum(['upskii.session_token', '__Secure-upskii.session_token']),
      value: z.string().regex(/^[^\s;,]+$/u),
    }),
  ]),
});

function demoEmail(id: string, role: 'teacher' | 'student') {
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 20);
  return 'qa-fleet+class-demo-' + hash + '-' + role + '@tuturuuu.com';
}

function demoTtl(value: string | undefined) {
  const match = /^(\d+)(s|m|h)?$/u.exec(value ?? '4h');
  const seconds = match
    ? Number(match[1]) * (match[2] === 'h' ? 3600 : match[2] === 'm' ? 60 : 1)
    : 0;
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86400)
    throw new Error('Upskii QA TTL must be between 60s and 24h.');
  return seconds;
}

async function runDemoCommand(
  action: string | undefined,
  flags: ParsedArgs['flags'],
  deps: UpskiiQaDeps
) {
  if (!action || action === 'help' || flags.help === true) {
    deps.write(upskiiDemoHelp + '\n');
    return;
  }
  const provision = action === 'provision';
  const revoke = action === 'revoke';
  const directory = getFlag(flags, provision ? 'out-dir' : 'run-dir');
  const allowed = provision
    ? ['out-dir', 'ttl', 'yes']
    : revoke
      ? ['run-dir', 'yes']
      : ['run-dir'];
  if (
    (!provision && !revoke && action !== 'list') ||
    !directory ||
    Object.keys(flags).some((key) => !allowed.includes(key)) ||
    ((provision || revoke) && flags.yes !== true)
  )
    throw new Error(upskiiDemoHelp);
  if (flags.ttl === true) throw new Error('Pass a value to --ttl.');
  const ttlSeconds = demoTtl(getFlag(flags, 'ttl'));
  const token = await requireQaBearer(deps);
  const admin = async (method: string, id: string, body?: object) => {
    const response = await request(
      deps.fetch,
      provisioner + (id ? '/' + id : ''),
      {
        method,
        headers: {
          authorization: 'Bearer ' + token,
          'x-qa-request-id': randomUUID(),
          'content-type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }
    );
    if (response.status !== (method === 'POST' && !id ? 201 : 200)) {
      await response.body?.cancel();
      throw new Error('Upskii demo provisioner refused the operation.');
    }
    return response.json() as Promise<unknown>;
  };
  let runDir = resolve(directory);
  try {
    if (provision)
      runDir = await mkdtemp(
        join(await ensurePrivateDir(runDir), 'upskii-demo-')
      );
    const anchor = await captureVerifiedDirectory(runDir);
    runDir = anchor.realDir;
    const save = async (name: string, value: unknown) => {
      await assertVerifiedDirectory(anchor);
      await writePrivateFile(join(runDir, name), JSON.stringify(value) + '\n');
    };
    const ids = provision
      ? { teacher: randomUUID(), student: randomUUID() }
      : demoRun.parse(
          await readPrivateJsonFile(
            join(runDir, 'metadata.json'),
            'demo metadata'
          )
        );
    if (provision) await save('metadata.json', ids);
    const users = [];
    let classId: string | undefined;
    for (const role of ['teacher', 'student'] as const) {
      const userId = ids[role];
      const email = demoEmail(userId, role);
      if (provision) {
        const sentAt = deps.now();
        const receipt = issuedIdentity.parse(
          await admin('POST', '', {
            requestId: userId,
            purpose: 'demo',
            role,
            ttlSeconds,
            ...(role === 'student' ? { teacherId: ids.teacher } : {}),
          })
        );
        const user = receipt.user;
        if (
          receipt.userId !== userId ||
          receipt.createdByRequestId !== userId ||
          user.userId !== userId ||
          user.email !== email ||
          user.role !== role ||
          Date.parse(user.expiresAt) > sentAt + ttlSeconds * 1000 + 15000
        )
          throw new Error('Invalid demo identity receipt.');
        await save(
          role + '.storage-state.json',
          await browserState(deps, user)
        );
        users.push({ userId, role, expiresAt: user.expiresAt });
        if (role === 'teacher') {
          const seeded = z
            .object({
              userId: z.literal(userId),
              classId: z.uuid(),
              outcome: z.literal('class-ready'),
            })
            .parse(
              await admin('POST', userId, {
                requestId: randomUUID(),
                purpose: 'demo',
              })
            );
          classId = seeded.classId;
        }
        continue;
      }
      const metadata = z
        .object({
          userId: z.literal(userId),
          isTest: z.literal(true),
          createdByRequestId: z.literal(userId),
          identity: z.object({
            email: z.literal(email),
            expiresAt: z.iso.datetime(),
          }),
          state: z.object({ disabled: z.boolean().optional() }),
        })
        .parse(await admin('GET', userId));
      if (revoke) {
        const state = demoStorage.parse(
          await readPrivateJsonFile(
            join(runDir, role + '.storage-state.json'),
            'demo storage state'
          )
        );
        const [cookie] = state.cookies;
        if (!metadata.state.disabled) {
          z.object({
            userId: z.literal(userId),
            outcome: z.literal('disabled'),
          }).parse(await admin('DELETE', userId, { requestId: randomUUID() }));
        }
        const response = await request(deps.fetch, sessionEndpoint, {
          headers: {
            cookie: cookie.name + '=' + cookie.value,
            accept: 'application/json',
          },
          cache: 'no-store',
        });
        if (response.status !== 200 || (await response.json()) !== null) {
          await response.body?.cancel();
          throw new Error('Upskii demo session refusal could not be verified.');
        }
      }
      users.push({
        userId,
        role,
        expiresAt: metadata.identity.expiresAt,
        disabled: revoke || metadata.state.disabled === true,
      });
    }
    if (provision) await save('metadata.json', { ...ids, classId, users });
    deps.write(JSON.stringify({ runDir, classId, users }) + '\n');
  } catch {
    throw new Error(
      'Upskii demo operation incomplete. Reconcile the exact UUIDs in the run directory before retrying: ' +
        runDir
    );
  }
}

export async function runUpskiiQaCommand(
  { flags, positionals }: ParsedArgs,
  deps: UpskiiQaDeps = {
    fetch,
    readBearer: async () =>
      process.env.UPSKII_QA_PROVISIONER_TOKEN?.trim() ||
      (await readUpskiiQaBearer({ env: 'prod' })),
    write: (line) => process.stdout.write(line),
    now: Date.now,
  }
) {
  if (positionals[0] === 'upskii') {
    if (positionals.length > 2) throw new Error(upskiiDemoHelp);
    return runDemoCommand(positionals[1], flags, deps);
  }
  if (positionals[0] === 'seed-class') {
    const parsed = z.uuid().safeParse(positionals[1]);
    if (
      positionals.length !== 2 ||
      !parsed.success ||
      flags.yes !== true ||
      Object.keys(flags).some(
        (flag) => !['product', 'yes', 'json'].includes(flag)
      )
    ) {
      throw new Error(
        'Usage: ttr qa seed-class <teacher-user-id> --product upskii --yes [--json].'
      );
    }
    const teacherId = parsed.data.toLowerCase();
    const token = await requireQaBearer(deps);
    try {
      const client = createUpskiiQaClient({
        command: 'qa seed-class',
        env: 'prod',
        fetch: deps.fetch,
        token,
      });
      const result = await client.seedClass(teacherId);
      if (
        result.userId !== teacherId ||
        result.outcome !== 'class-ready' ||
        !z.uuid().safeParse(result.classId).success
      ) {
        throw new Error('Invalid class receipt.');
      }
      deps.write(
        JSON.stringify({
          product: 'upskii',
          outcome: result.outcome,
          userId: teacherId,
          classId: result.classId,
        }) + '\n'
      );
    } catch {
      throw new Error(
        `Upskii QA class seeding did not complete. Reconcile the release_smoke reservation for teacher ${teacherId} before retrying.`
      );
    }
    return;
  }

  const issue =
    positionals.length === 2 &&
    positionals[0] === 'account' &&
    positionals[1] === 'issue';
  const session = positionals.length === 1 && positionals[0] === 'session';
  if (!issue && !session)
    throw new Error(
      'Upskii QA supports account issue, session, and seed-class.'
    );
  const allowed = ['product', 'role', 'ttl', 'workspace', 'json'];
  if (session) allowed.push('out');
  for (const key of Object.keys(flags)) {
    if (!allowed.includes(key) || (key !== 'json' && !getFlag(flags, key))) {
      throw new Error('Unsupported or missing Upskii QA option value.');
    }
  }
  const role = getFlag(flags, 'role');
  if (role !== 'teacher' && role !== 'student')
    throw new Error('Upskii QA supports teacher and student roles.');
  if ((getFlag(flags, 'workspace') ?? 'qa') !== 'qa') {
    throw new Error('Upskii QA requires --workspace qa.');
  }
  const ttlSeconds = parseQaTtlSeconds(getFlag(flags, 'ttl'));
  const output = getFlag(flags, 'out');
  if (session && !output) throw new Error('Pass --out <storageState.json>.');
  if (output && !(await stat(dirname(resolve(output)))).isDirectory()) {
    throw new Error('Upskii QA output directory does not exist.');
  }
  const bearer = await requireQaBearer(deps);
  const requestId = randomUUID();
  const runLabel = 'ttr-' + requestId.replaceAll('-', '').slice(0, 24);
  const sentAt = deps.now();
  let userId = requestId;
  try {
    const response = await request(deps.fetch, provisioner, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + bearer,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ requestId, runLabel, role, ttlSeconds }),
    });
    if (response.status !== 201) {
      await response.body?.cancel();
      throw new Error('Upskii QA provisioner refused the request.');
    }
    const parsed = issuedIdentity.safeParse(await response.json());
    if (!parsed.success)
      throw new Error('Invalid Upskii QA provisioner receipt.');
    const { user } = parsed.data;
    const expiry = Date.parse(user.expiresAt);
    if (
      parsed.data.createdByRequestId !== requestId ||
      parsed.data.userId !== requestId ||
      user.userId !== requestId ||
      user.email !== 'qa-fleet+' + runLabel + '-' + role + '@tuturuuu.com' ||
      user.runLabel !== runLabel ||
      user.role !== role ||
      expiry <= deps.now() ||
      expiry > sentAt + ttlSeconds * 1000 + 15_000
    )
      throw new Error('Upskii QA provisioner receipt scope mismatch.');

    userId = user.userId;
    const summary = {
      product: 'upskii',
      requestId,
      userId,
      email: user.email,
      role,
      expiresAt: user.expiresAt,
    };
    let path: string;
    if (session && output) {
      const state = await browserState(deps, user);
      path = await writePrivateFile(output, JSON.stringify(state) + '\n');
    } else {
      const home = qaHome();
      await ensurePrivateDirectory(home);
      const dir = await mkdtemp(join(home, 'upskii-'));
      path = await writePrivateFile(
        join(dir, 'credentials.json'),
        JSON.stringify({ ...summary, password: user.password }) + '\n'
      );
    }
    deps.write(JSON.stringify({ ...summary, path }) + '\n');
  } catch {
    throw new Error(
      'Upskii QA request did not complete. Reconcile request ' +
        requestId +
        ' and QA user ' +
        userId +
        ' before retrying.'
    );
  }
}
