import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { EngineOptions } from '../lumen/engine.ts';
import type { Readable, Writable } from 'node:stream';

type Child = ChildProcessByStdio<Writable, Readable, null>;
type Profile = {
  home: string;
  data: string;
  tmp: string;
  keychain: boolean;
  port: number;
};
type Check = (pid: number, parent: number) => Promise<void>;
const refuse = (): never => {
  throw new Error('Unverified engine process');
};

/**
 * The name that an app's own engine is signed with. Saved keys belong to that
 * name, so the public app keeps the one that its people already have.
 */
function engineOf(bundle: string): string {
  if (bundle === 'com.tuturuuu.desktop') return 'com.tuturuuu.desktop.lumen';
  // No whole name here: the packaging of the public app replaces Nightly's.
  if (/^com\.tuturuuu\.desktop\.(?:nightly|canary|dev)$/.test(bundle))
    return bundle + '.engine';
  return refuse();
}

export async function authorizeBuild(
  bundle: string,
  build: number | null | undefined,
  digest: string,
  code: string,
  run: (tool: string, args: string[]) => Promise<string>
) {
  if (
    !build ||
    !Number.isSafeInteger(build) ||
    build < 1 ||
    !/^[a-f0-9]{64}$/.test(digest)
  )
    refuse();
  const check = processCheck(bundle, code, run);
  const rule = [
    'anchor apple generic',
    `identifier "${bundle}"`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
    `info[TuturuuuBuild] = "${build}"`,
    `info[TuturuuuEngineSHA256] = "${digest}"`,
    `info[TuturuuuEngineCDHash] = "${code}"`,
  ].join(' and ');
  await run('/usr/bin/codesign', [
    '--verify',
    '-R',
    '=' + rule,
    String(process.pid),
  ]);
  return check;
}

export function processCheck(
  bundle: string,
  hash: string,
  run: (tool: string, args: string[]) => Promise<string>
): Check {
  const engine = engineOf(bundle);
  if (!/^[a-f0-9]{40}$/.test(hash)) refuse();
  const rule = [
    'anchor apple generic',
    `identifier "${engine}"`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
    `cdhash H"${hash}"`,
  ].join(' and ');
  return async (pid, parent) => {
    const read = () =>
      run('/bin/ps', ['-p', String(pid), '-o', 'ppid=', '-o', 'lstart=']);
    const before = await read();
    if (
      !before.trim().startsWith(String(parent) + ' ') ||
      before.trim().includes('\n')
    )
      refuse();
    // A numeric target asks codesign to validate the running process.
    await run('/usr/bin/codesign', ['--verify', '-R', '=' + rule, String(pid)]);
    if ((await read()) !== before) refuse();
  };
}

export function approveLaunch(
  child: Child,
  profile: Profile,
  check: Check,
  current: () => boolean,
  stop: (reason: 'verified-eof' | 'verification-failed') => void
): Promise<number> {
  const first = Promise.withResolvers<number>();
  let guardian = 0,
    service = 0,
    closed = false;
  const seen = new Set<string>();
  const active = () =>
    !closed &&
    child.exitCode === null &&
    child.signalCode === null &&
    child.stdin.writable &&
    !child.stdin.writableEnded &&
    current();
  function finish(reason: 'verified-eof' | 'verification-failed') {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    first.reject(new Error('Engine verification failed'));
    stop(reason);
  }
  const fail = () => finish('verification-failed');
  let timer = setTimeout(fail, 15000);
  async function answer(line: Buffer) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(line);
    const frame = JSON.parse(text);
    const { kind, pid, nonce } = frame;
    if (
      !active() ||
      JSON.stringify(frame) !== text ||
      Object.keys(frame).sort().join() !== 'kind,nonce,pid' ||
      !Number.isSafeInteger(pid) ||
      pid < 2 ||
      typeof nonce !== 'string' ||
      !/^[a-f0-9]{64}$/.test(nonce) ||
      seen.has(nonce)
    )
      refuse();
    if (seen.size >= 65536) refuse();
    seen.add(nonce);
    if (!guardian) {
      if (kind !== 'guardian' || pid !== child.pid) refuse();
    } else if (!service) {
      if (kind !== 'service' || pid === guardian) refuse();
    } else if (
      (kind !== 'document' &&
        kind !== 'speech' &&
        !(kind === 'unlock' && profile.keychain)) ||
      pid === guardian ||
      pid === service
    )
      refuse();
    clearTimeout(timer);
    timer = setTimeout(fail, 15000);
    await check(pid, service || guardian || process.pid);
    if (!active()) refuse();
    if (kind === 'service') {
      if (![profile.home, profile.data, profile.tmp].every(isAbsolute))
        refuse();
      frame.profile = profile;
    }
    const reply = JSON.stringify(frame) + '\n';
    if (Buffer.byteLength(reply) > 16384 || !child.stdin.write(reply)) refuse();
    if (kind === 'guardian') guardian = pid;
    if (kind === 'service') {
      service = pid;
      first.resolve(pid);
    }
    if (service) clearTimeout(timer);
  }
  child.stdin.once('error', fail);
  void (async () => {
    let pending = Buffer.alloc(0);
    for await (const chunk of child.stdout) {
      pending = Buffer.concat([pending, chunk]);
      let end;
      while ((end = pending.indexOf(10)) >= 0) {
        if (end >= 16384) refuse();
        await answer(pending.subarray(0, end));
        pending = pending.subarray(end + 1);
      }
      if (pending.length >= 16384) refuse();
    }
    // A verified guardian can close stdout before its exit status arrives.
    // A partial frame or an unfinished handshake is still a protocol error.
    finish(service && !pending.length ? 'verified-eof' : 'verification-failed');
  })().catch(fail);
  return first.promise;
}

export function spawnGuardian(
  options: EngineOptions,
  env: NodeJS.ProcessEnv,
  port: number,
  log: string
) {
  const { program, keychain, approval: gate } = options;
  const isMac = process.platform === 'darwin',
    isWindows = process.platform === 'win32';
  /** The engine's program reads settings from no folder of anybody's. */
  const PLAIN = [
    `--config=${isWindows ? 'NUL' : '/dev/null'}`,
    '--no-env-file',
  ];
  const scratch = gate
    ? mkdtempSync('/private/tmp/desktop-engine-')
    : undefined;
  const how = gate
    ? ['desktop-verified']
    : isMac
      ? ['desktop-guardian', String(port), keychain ? 'keychain' : 'off', log]
      : [
          ...PLAIN,
          join(dirname(program), 'guardian.cjs'),
          program,
          String(port),
          log,
        ];
  try {
    const guardian = spawn(program, how, {
      // It has to outlive the app for a moment.
      detached: true,
      windowsHide: true,
      // A settings file in the folder it starts in could change its code.
      cwd: isWindows ? join(env.SYSTEMROOT ?? '', 'System32') : '/',
      stdio: ['pipe', 'pipe', 'ignore'],
      env: scratch
        ? {
            PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
            // macOS looks for the person's keychain here, and only as the
            // process started: a name given later changes nothing for it.
            HOME: env.HOME ?? scratch,
            TMPDIR: scratch,
            LUMEN_OFFLINE: options.offline ? '1' : '0',
            ...(options.works && { LUMEN_BACKGROUND: '1' }),
          }
        : isMac
          ? env
          : { ...env, BUN_BE_BUN: '1' },
    });
    return { guardian, scratch };
  } catch (error) {
    if (scratch) rmSync(scratch, { force: true, recursive: true });
    throw error;
  }
}
