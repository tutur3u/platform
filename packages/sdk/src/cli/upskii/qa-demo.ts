import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, readdir, realpath } from 'node:fs/promises';
import { hostname, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { type ParsedArgs, getFlag } from '../args';
import {
  ensurePrivateDirectory,
  qaHome,
  readPrivateJsonFile as readPrivateSecretJson,
  writePrivateFile,
} from '../qa-users-secrets';
import {
  assertNoUntrustedPathSymlinks,
  assertTrustedDirectoryAncestors,
  assertVerifiedDirectory,
  captureVerifiedDirectory,
  readPrivateJsonFile,
  type VerifiedDirectory,
} from './http';
import {
  browserState,
  issuedIdentity,
  provisioner,
  request,
  requireQaBearer,
  sessionEndpoint,
  type UpskiiQaDeps,
} from './qa-session';

export const upskiiDemoHelp = [
  'ttr qa upskii provision --out-dir <dir> [--ttl 4h] --yes',
  'ttr qa upskii list (--run-dir <dir> | --out-dir <dir>) [--all]',
  'ttr qa upskii revoke --run-dir <dir> --yes',
  'ttr qa upskii revoke-legacy-account --user-id <uuid> --confirm <same uuid>',
  'Issues a private class with a teacher and learner. TTL range: 60s–24h.',
  'list shows runs issued by the current operator; --all shows every run.',
].join('\n');

const RUN_PREFIX = 'upskii-demo-';

const operatorSchema = z.object({
  user: z.string().min(1).max(256),
  host: z.string().min(1).max(256),
  credential: z.string().regex(/^[0-9a-f]{32}$/u),
});
type DemoOperator = z.infer<typeof operatorSchema>;

const demoRun = z.object({
  teacher: z.uuid(),
  student: z.uuid(),
  classId: z.uuid().optional(),
  operator: operatorSchema.optional(),
});
type DemoRun = z.infer<typeof demoRun>;
type Role = 'teacher' | 'student';

const demoStorage = z.object({
  cookies: z.tuple([
    z.object({
      name: z.enum(['upskii.session_token', '__Secure-upskii.session_token']),
      value: z.string().regex(/^[^\s;,]+$/u),
    }),
  ]),
});

/**
 * The operator a run belongs to: the local account, the host and a
 * fingerprint of the provisioner credential (never the credential itself).
 * The fingerprint is an HMAC keyed by a per-host salt, so a weak credential
 * cannot be confirmed offline from a copied metadata file.
 */
export function demoOperator(bearer: string, salt: string): DemoOperator {
  return {
    user: userInfo().username,
    host: hostname(),
    credential: createHmac('sha256', salt)
      .update('upskii-qa-demo-operator\0' + bearer)
      .digest('hex')
      .slice(0, 32),
  };
}

/** Reads, or creates once, the owner-only per-host operator salt. */
export async function hostOperatorSalt(home = qaHome()): Promise<string> {
  await ensurePrivateDirectory(home);
  const path = join(home, 'qa-demo-operator.salt');
  const saltSchema = z.object({ salt: z.string().regex(/^[a-f0-9]{64}$/u) });
  const existing = await readPrivateSecretJson(path);
  if (existing !== undefined) return saltSchema.parse(existing).salt;
  const salt = randomBytes(32).toString('hex');
  try {
    const handle = await open(
      path,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600
    );
    try {
      await handle.writeFile(JSON.stringify({ salt }) + '\n', 'utf8');
    } finally {
      await handle.close();
    }
    return salt;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return saltSchema.parse(await readPrivateSecretJson(path)).salt;
  }
}

function sameOperator(a: DemoOperator | undefined, b: DemoOperator) {
  return (
    a !== undefined &&
    a.user === b.user &&
    a.host === b.host &&
    a.credential === b.credential
  );
}

/**
 * Validates the deepest existing ancestor (owner, permissions, no symlinks)
 * before creating anything, then creates the directory owner-only and
 * returns its verified identity.
 */
export async function ensureVerifiedPrivateDir(
  dirPath: string
): Promise<VerifiedDirectory> {
  const resolved = resolve(dirPath);
  await assertNoUntrustedPathSymlinks(resolved);
  let existing = resolved;
  while (!(await lstat(existing).catch(() => null))) {
    const parent = dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  await assertTrustedDirectoryAncestors(await realpath(existing));
  await ensurePrivateDirectory(resolved);
  return captureVerifiedDirectory(resolved);
}

const digest = (value: string, length: number) =>
  createHash('sha256')
    .update(value.toLowerCase())
    .digest('hex')
    .slice(0, length);

/**
 * The run label the provisioner stamps on a class demo teacher and every
 * learner issued into that teacher's class.
 */
function demoCohort(teacherId: string) {
  return 'class-demo-' + digest(teacherId, 20);
}

function demoEmail(run: Pick<DemoRun, 'teacher' | 'student'>, role: Role) {
  const cohort = demoCohort(run.teacher);
  return role === 'teacher'
    ? 'qa-fleet+' + cohort + '-teacher@tuturuuu.com'
    : 'qa-fleet+' +
        cohort +
        '-' +
        digest(run.student, 12) +
        '-student@tuturuuu.com';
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

function incomplete(runDir: string) {
  return new Error(
    'Upskii demo operation incomplete. Reconcile the exact UUIDs in the run directory before retrying: ' +
      runDir
  );
}

type Admin = (method: string, id: string, body?: object) => Promise<unknown>;

function adminClient(deps: UpskiiQaDeps, token: string): Admin {
  return async (method, id, body) => {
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
}

const lookupSchema = (userId: string) =>
  z.object({
    userId: z.literal(userId),
    isTest: z.literal(true),
    createdByRequestId: z.literal(userId),
    classId: z.uuid().optional(),
    identity: z.object({ email: z.email(), expiresAt: z.iso.datetime() }),
    user: z.object({
      userId: z.literal(userId),
      email: z.email(),
      runLabel: z.string(),
    }),
    state: z.object({
      disabled: z.boolean().optional(),
      revoked: z.boolean().optional(),
    }),
  });

/**
 * The run label and address a learner carried before class demo learners
 * joined their teacher's cohort: both derived from the learner's own id,
 * exactly as that provisioner hashed it.
 */
function legacyLearnerLabel(studentId: string) {
  return (
    'class-demo-' +
    createHash('sha256').update(studentId).digest('hex').slice(0, 20)
  );
}

function legacyLearnerEmail(studentId: string) {
  return 'qa-fleet+' + legacyLearnerLabel(studentId) + '-student@tuturuuu.com';
}

type DemoLookup = z.infer<ReturnType<typeof lookupSchema>>;

function matchesIdentity(lookup: DemoLookup, runLabel: string, email: string) {
  return (
    lookup.user.runLabel === runLabel &&
    lookup.user.email === email &&
    lookup.identity.email === email
  );
}

function matchesLegacyLearner(lookup: DemoLookup, studentId: string) {
  return matchesIdentity(
    lookup,
    legacyLearnerLabel(studentId),
    legacyLearnerEmail(studentId)
  );
}

/**
 * Cohort identity is bound to the teacher. A legacy identity derives from
 * the learner alone, so run revoke also needs the provisioner's class link.
 */
function lookupRunMatch(
  lookup: DemoLookup,
  run: DemoRun,
  role: Role
): 'cohort' | 'legacy' | null {
  if (matchesIdentity(lookup, demoCohort(run.teacher), demoEmail(run, role)))
    return 'cohort';
  if (role === 'student' && matchesLegacyLearner(lookup, run.student))
    return 'legacy';
  return null;
}

async function readRun(anchor: VerifiedDirectory): Promise<DemoRun> {
  return demoRun.parse(
    await readPrivateJsonFile(
      join(anchor.realDir, 'metadata.json'),
      'demo metadata'
    )
  );
}

async function provision(
  outDir: string,
  ttlSeconds: number,
  deps: UpskiiQaDeps,
  admin: Admin,
  operator: DemoOperator
) {
  // Ancestors are validated before anything is created, and the run
  // directory is a fresh 0700 mkdtemp child of that verified parent.
  const parent = await ensureVerifiedPrivateDir(outDir);
  let runDir = parent.realDir;
  try {
    const created = await mkdtemp(join(parent.realDir, RUN_PREFIX));
    runDir = created;
    await assertVerifiedDirectory(parent);
    const anchor = await captureVerifiedDirectory(created);
    if (dirname(anchor.realDir) !== parent.realDir) throw incomplete(runDir);
    runDir = anchor.realDir;
    const save = async (name: string, value: unknown) => {
      await assertVerifiedDirectory(anchor);
      await writePrivateFile(
        join(anchor.realDir, name),
        JSON.stringify(value) + '\n',
        { parentIdentity: anchor }
      );
    };
    const ids = { teacher: randomUUID(), student: randomUUID(), operator };
    await save('metadata.json', ids);
    const users = [];
    let classId: string | undefined;
    for (const role of ['teacher', 'student'] as const) {
      const userId = ids[role];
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
        user.email !== demoEmail(ids, role) ||
        user.runLabel !== demoCohort(ids.teacher) ||
        user.role !== role ||
        Date.parse(user.expiresAt) > sentAt + ttlSeconds * 1000 + 15000
      )
        throw new Error('Invalid demo identity receipt.');
      await save(role + '.storage-state.json', await browserState(deps, user));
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
    }
    await save('metadata.json', { ...ids, classId, users });
    deps.write(JSON.stringify({ runDir, classId, users }) + '\n');
  } catch {
    throw incomplete(runDir);
  }
}

async function listRun(anchor: VerifiedDirectory, run: DemoRun, admin: Admin) {
  const users = [];
  for (const role of ['teacher', 'student'] as const) {
    const userId = run[role];
    const metadata = lookupSchema(userId).parse(await admin('GET', userId));
    const match = lookupRunMatch(metadata, run, role);
    if (!match) throw new Error('Demo identity mismatch.');
    users.push({
      userId,
      role,
      ...(match === 'legacy' ? { legacy: true } : {}),
      expiresAt: metadata.identity.expiresAt,
      disabled: metadata.state.disabled === true,
      ...(metadata.state.revoked === undefined
        ? {}
        : { revoked: metadata.state.revoked }),
    });
  }
  return { runDir: anchor.realDir, classId: run.classId, users };
}

/**
 * Revokes each account independently: one account's missing storage file or
 * failed check leaves the other eligible if its run binding is verified.
 * A legacy learner needs a server-attested enrollment in the teacher's
 * reserved class. The class ID in local metadata is informational.
 */
async function revokeRun(
  anchor: VerifiedDirectory,
  run: DemoRun,
  deps: UpskiiQaDeps,
  admin: Admin
) {
  let complete = true;
  let teacherClassId: string | undefined;
  const users = [];
  for (const role of ['teacher', 'student'] as const) {
    const userId = run[role];
    const result: {
      userId: string;
      role: typeof role;
      lookup: 'matched' | 'mismatch' | 'unverified';
      legacy?: true;
      disabled: boolean;
      sessionRefused: boolean | null;
      expiresAt?: string;
    } = {
      userId,
      role,
      lookup: 'unverified',
      disabled: false,
      sessionRefused: null,
    };
    users.push(result);
    let lookup: unknown;
    try {
      lookup = await admin('GET', userId);
    } catch {
      complete = false;
      continue;
    }
    const metadata = lookupSchema(userId).safeParse(lookup);
    if (!metadata.success) {
      complete = false;
      continue;
    }
    const match = lookupRunMatch(metadata.data, run, role);
    if (!match) {
      result.lookup = 'mismatch';
      complete = false;
      continue;
    }
    result.expiresAt = metadata.data.identity.expiresAt;
    if (match === 'legacy') {
      result.legacy = true;
      if (!teacherClassId || metadata.data.classId !== teacherClassId) {
        complete = false;
        continue;
      }
    }
    if (role === 'teacher') teacherClassId = metadata.data.classId;
    result.lookup = 'matched';
    try {
      await disableDemoIdentity(userId, admin);
      result.disabled = true;
    } catch {
      complete = false;
      continue;
    }
    try {
      await assertVerifiedDirectory(anchor);
      const [cookie] = demoStorage.parse(
        await readPrivateJsonFile(
          join(anchor.realDir, role + '.storage-state.json'),
          'demo storage state'
        )
      ).cookies;
      const response = await request(deps.fetch, sessionEndpoint, {
        headers: {
          cookie: cookie.name + '=' + cookie.value,
          accept: 'application/json',
        },
        cache: 'no-store',
      });
      if (response.status === 200)
        result.sessionRefused = (await response.json()) === null;
      else {
        await response.body?.cancel();
        result.sessionRefused = false;
      }
    } catch {
      result.sessionRefused = null;
    }
    if (result.sessionRefused !== true) complete = false;
  }
  deps.write(
    JSON.stringify({ runDir: anchor.realDir, classId: run.classId, users }) +
      '\n'
  );
  if (!complete) throw incomplete(anchor.realDir);
}

async function disableDemoIdentity(userId: string, admin: Admin) {
  return z
    .object({
      userId: z.literal(userId),
      outcome: z.literal('disabled'),
    })
    .parse(await admin('DELETE', userId, { requestId: randomUUID() }));
}

async function revokeLegacyAccount(
  flags: ParsedArgs['flags'],
  deps: UpskiiQaDeps
) {
  const target = z.uuid().safeParse(getFlag(flags, 'user-id'));
  if (
    !target.success ||
    getFlag(flags, 'confirm') !== target.data ||
    Object.keys(flags).some((key) => key !== 'user-id' && key !== 'confirm')
  ) {
    throw new Error('Pass a UUID with --user-id and repeat it in --confirm.');
  }
  const userId = target.data.toLowerCase();
  const admin = adminClient(deps, await requireQaBearer(deps));
  const verified = lookupSchema(userId).safeParse(await admin('GET', userId));
  if (!verified.success || !matchesLegacyLearner(verified.data, userId))
    throw new Error('Could not verify a legacy Upskii QA learner.');
  const receipt = await disableDemoIdentity(userId, admin);
  deps.write(JSON.stringify(receipt) + '\n');
}

async function listRoot(
  rootDir: string,
  operator: DemoOperator,
  all: boolean,
  deps: UpskiiQaDeps,
  admin: Admin
) {
  const root = await captureVerifiedDirectory(resolve(rootDir));
  const entries = await readdir(root.realDir, { withFileTypes: true });
  const runs = [];
  let otherOperators = 0;
  let unreadable = 0;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !entry.name.startsWith(RUN_PREFIX)) continue;
    try {
      await assertVerifiedDirectory(root);
      const anchor = await captureVerifiedDirectory(
        join(root.realDir, entry.name)
      );
      const run = await readRun(anchor);
      if (!all && !sameOperator(run.operator, operator)) {
        otherOperators += 1;
        continue;
      }
      runs.push(await listRun(anchor, run, admin));
    } catch {
      unreadable += 1;
    }
  }
  deps.write(
    JSON.stringify({
      outDir: root.realDir,
      runs,
      ...(all ? {} : { otherOperators }),
      unreadable,
    }) + '\n'
  );
}

export async function runDemoCommand(
  action: string | undefined,
  flags: ParsedArgs['flags'],
  deps: UpskiiQaDeps
) {
  if (!action || action === 'help' || flags.help === true) {
    deps.write(upskiiDemoHelp + '\n');
    return;
  }
  if (action === 'revoke-legacy-account')
    return revokeLegacyAccount(flags, deps);
  const allowed =
    action === 'provision'
      ? ['out-dir', 'ttl', 'yes']
      : action === 'revoke'
        ? ['run-dir', 'yes']
        : action === 'list'
          ? ['run-dir', 'out-dir', 'all']
          : null;
  const runDirFlag = getFlag(flags, 'run-dir');
  const outDirFlag = getFlag(flags, 'out-dir');
  if (
    !allowed ||
    Object.keys(flags).some((key) => !allowed.includes(key)) ||
    (action !== 'list' && flags.yes !== true) ||
    (action === 'provision' && !outDirFlag) ||
    (action === 'revoke' && !runDirFlag) ||
    (action === 'list' && !runDirFlag === !outDirFlag) ||
    (flags.all !== undefined && flags.all !== true)
  )
    throw new Error(upskiiDemoHelp);
  if (flags.ttl === true) throw new Error('Pass a value to --ttl.');
  const ttlSeconds = demoTtl(getFlag(flags, 'ttl'));
  const token = await requireQaBearer(deps);
  const admin = adminClient(deps, token);
  const operator = demoOperator(
    token,
    await (deps.operatorSalt ?? (() => hostOperatorSalt()))()
  );

  if (action === 'provision')
    return provision(outDirFlag!, ttlSeconds, deps, admin, operator);
  if (outDirFlag)
    return listRoot(outDirFlag, operator, flags.all === true, deps, admin);

  const runDir = resolve(runDirFlag!);
  let anchor: VerifiedDirectory;
  let run: DemoRun;
  try {
    anchor = await captureVerifiedDirectory(runDir);
    run = await readRun(anchor);
  } catch {
    throw incomplete(runDir);
  }
  if (action === 'list') {
    if (flags.all !== true && !sameOperator(run.operator, operator))
      throw new Error(
        'This Upskii demo run belongs to another operator. Pass --all to list it.'
      );
    try {
      deps.write(JSON.stringify(await listRun(anchor, run, admin)) + '\n');
    } catch {
      throw incomplete(anchor.realDir);
    }
    return;
  }
  return revokeRun(anchor, run, deps, admin);
}
