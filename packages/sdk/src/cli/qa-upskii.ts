import { randomUUID } from 'node:crypto';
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
import { readUpskiiQaBearer } from './upskii/qa-credential';
import { createUpskiiQaClient } from './upskii/qa-client';
import { runUpskiiQaLifecycle } from './upskii/qa-lifecycle';
import { runDemoCommand, upskiiDemoHelp } from './upskii/qa-demo';
import {
  browserState,
  issuedIdentity,
  provisioner,
  provisionerReceipt,
  request,
  requireQaBearer,
  type UpskiiQaDeps,
} from './upskii/qa-session';

export { upskiiDemoHelp };

export async function runUpskiiQaCommand(
  { flags, positionals }: ParsedArgs,
  deps: UpskiiQaDeps = {
    fetch,
    readBearer: () => readUpskiiQaBearer({ env: 'prod' }),
    write: (line) => process.stdout.write(line),
    now: Date.now,
  }
) {
  if (positionals[0] === 'upskii') {
    if (positionals.length > 2) throw new Error(upskiiDemoHelp);
    return runDemoCommand(positionals[1], flags, deps);
  }
  if (positionals[0] === 'users') {
    throw new Error(
      'Use ttr external upskii qa users --help for Upskii identity operations.'
    );
  }
  if (positionals[0] === 'list' || positionals[0] === 'cleanup') {
    return runUpskiiQaLifecycle({ flags, positionals }, deps);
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
      'Upskii QA supports account issue, session, list, cleanup, and seed-class.'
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
  const home = qaHome();
  await ensurePrivateDirectory(home);
  const dir = await mkdtemp(join(home, 'upskii-'));
  const receiptPath = join(dir, 'receipt.json');
  const operation = {
    product: 'upskii',
    requestId,
    userId: requestId,
    runLabel,
    role,
    ttlSeconds,
    requestedAt: new Date(sentAt).toISOString(),
  };
  const saveReceipt = (details: object) =>
    writePrivateFile(
      receiptPath,
      JSON.stringify({ ...operation, ...details }) + '\n'
    );
  await saveReceipt({ phase: 'pending' });

  let httpStatus: number | undefined;
  let receiptId: string | undefined;
  let phase = 'provisioning';
  let identity: { email: string; expiresAt: string } | undefined;
  try {
    const response = await request(deps.fetch, provisioner, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + bearer,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ requestId, runLabel, role, ttlSeconds }),
    });
    httpStatus = response.status;
    const body: unknown = await response.json().catch(() => null);
    receiptId = provisionerReceipt.safeParse(body).data?.receiptId;
    if (httpStatus !== 201) {
      throw new Error('Upskii QA provisioner refused the request.');
    }
    const parsed = issuedIdentity.safeParse(body);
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

    phase = session ? 'session' : 'credentials';
    identity = { email: user.email, expiresAt: user.expiresAt };
    const summary = {
      ...operation,
      httpStatus,
      receiptId,
      ...identity,
    };
    await saveReceipt({ ...summary, phase });
    const path =
      session && output
        ? await writePrivateFile(
            output,
            JSON.stringify(await browserState(deps, user)) + '\n'
          )
        : await writePrivateFile(
            join(dir, 'credentials.json'),
            JSON.stringify({
              ...summary,
              env: 'prod',
              password: user.password,
            }) + '\n'
          );
    await saveReceipt({ ...summary, phase: 'complete', path });
    deps.write(JSON.stringify({ ...summary, path, receiptPath }) + '\n');
  } catch {
    // The pending receipt still identifies the request if the disk write fails.
    await saveReceipt({ ...identity, phase, httpStatus, receiptId }).catch(
      () => undefined
    );
    const status = httpStatus === undefined ? '' : ' (HTTP ' + httpStatus + ')';
    const serverReceipt = receiptId ? ' Server receipt ' + receiptId + '.' : '';
    throw new Error(
      'Upskii QA ' +
        phase +
        ' did not complete' +
        status +
        '.' +
        serverReceipt +
        ' Reconcile request ' +
        requestId +
        ' for run ' +
        runLabel +
        ' before retrying. Local receipt ' +
        receiptPath +
        '.'
    );
  }
}
