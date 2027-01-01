import { awakeTimeout } from '../data/awake';
import { randomBytes } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { Readable } from 'node:stream';

type Worker = 'document' | 'speech' | 'unlock';
type Role = 'guardian' | 'service' | Worker;
type Frame = Record<string, unknown>;
type Profile = { home: string; data: string; tmp: string; port: number; keychain: boolean };
const invalid = (): never => { throw new Error('Launch refused'); };
const fields = (value: Frame, keys: string) => Object.keys(value).sort().join(' ') === keys;
const limit = 16384;

export function checkedProfile(value: unknown): Profile {
  const p = value as Profile;
  if (!p || !fields(p, 'data home keychain port tmp') || typeof p.keychain !== 'boolean' ||
      !Number.isInteger(p.port) || p.port < 1 || p.port > 65535 || p.port === 4747 ||
      ![p.home, p.data, p.tmp].every(path => typeof path === 'string' && isAbsolute(path) && !path.includes('\0'))) invalid();
  return p;
}

export function frames(input: Readable, accept: (value: Frame) => void, fail: () => void) {
  let rest = Buffer.alloc(0);
  let closed = false;
  const stop = () => { if (!closed) { closed = true; fail(); } };
  input.once('end', stop).once('error', stop).once('close', stop);
  input.on('data', (bytes: Buffer) => {
    if (closed) return;
    try {
      let start = 0;
      while (start < bytes.length) {
        const end = bytes.indexOf(10, start);
        const slice = bytes.subarray(start, end < 0 ? bytes.length : end);
        if (rest.length + slice.length > limit) invalid();
        rest = Buffer.concat([rest, slice]);
        if (end < 0) break;
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(rest);
        const value = JSON.parse(text);
        if (JSON.stringify(value) !== text) invalid();
        rest = Buffer.alloc(0);
        if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
        accept(value);
        start = end + 1;
      }
    } catch { stop(); }
  });
}

// The verifier is in the native parent. A nonce correlates its decision with
// one live pipe. It is not a signing identity or a secret.
export class LaunchGate {
  private readonly pending = new Map<string, (reply: Frame) => void>();
  constructor(private readonly send: (frame: Frame) => void, private readonly failed: () => void) {}

  request(kind: Role, pid: number, approved: (profile?: Profile) => void) {
    if (this.pending.size >= 8 || !Number.isSafeInteger(pid) || pid <= 1) invalid();
    const nonce = randomBytes(32).toString('hex');
    const timeout = setTimeout(() => {
      this.pending.delete(nonce);
      this.failed();
    }, 15000);
    this.pending.set(nonce, reply => {
      clearTimeout(timeout);
      if (reply.pid !== pid || reply.kind !== kind ||
          !fields(reply, kind === 'service' ? 'kind nonce pid profile' : 'kind nonce pid')) invalid();
      approved(kind === 'service' ? checkedProfile(reply.profile) : undefined);
    });
    this.send({ kind, pid, nonce });
  }

  receive(reply: Frame) {
    const nonce = reply.nonce;
    if (typeof nonce !== 'string') return invalid();
    const accept = this.pending.get(nonce);
    if (!accept || !this.pending.delete(nonce)) return invalid();
    accept(reply);
  }
}

export const output = (frame: Frame) => { process.stdout.write(JSON.stringify(frame) + '\n'); };
export const disposable = () => {
  const { HOME, TMPDIR, LUMEN_OFFLINE, LUMEN_BACKGROUND } = process.env;
  if (!HOME || !TMPDIR || !isAbsolute(HOME) || !isAbsolute(TMPDIR) ||
      process.env.LUMEN_HOME !== undefined || process.env.LUMEN_KEYCHAIN !== undefined ||
      !['0', '1'].includes(LUMEN_OFFLINE ?? '')) return invalid();
  return { HOME, TMPDIR, LUMEN_OFFLINE: LUMEN_OFFLINE!, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...(LUMEN_BACKGROUND === '1' && { LUMEN_BACKGROUND }) };
};

let workers: { gate: LaunchGate; env: ReturnType<typeof disposable> } | undefined;
export const workerEnvironment = () => workers?.env;
export function allowWorker(kind: Worker, pid: number) {
  return new Promise<void>(resolve => {
    if (!workers) return invalid();
    workers.gate.request(kind, pid, () => resolve());
  });
}

export function waitForProfile() {
  const env = disposable();
  return new Promise<number>(resolve => {
    const stop = () => process.exit(1);
    const gate = new LaunchGate(output, stop);
    frames(process.stdin, reply => gate.receive(reply), stop);
    process.stdout.once('error', stop);
    gate.request('service', process.pid, profile => {
      if (!profile) return invalid();
      workers = { env, gate };
      process.env.HOME = profile.home;
      process.env.LUMEN_HOME = profile.data;
      process.env.TMPDIR = profile.tmp;
      if (!profile.keychain) process.env.LUMEN_KEYCHAIN = 'off';
      resolve(profile.port);
    });
  });
}

// Start with an empty input pipe and a disposable environment. The parent
// verifies this exact child before any document or unlock request is written.
// Neither has any use for a network, and the switch cannot reach a worker that runs already.
const launch = (env: ReturnType<typeof disposable>) => Bun.spawn([process.execPath, 'verified-worker'], {
  cwd: '/', env: { ...env, LUMEN_OFFLINE: '1' }, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore',
});

export async function checkedWorker(kind: Exclude<Worker, 'speech'>, input: Buffer, signal?: AbortSignal, ms = 155000) {
  const env = workerEnvironment();
  if (!env) return invalid();
  signal?.throwIfAborted();
  const child = launch(env);
  return transferToWorker(child, allowWorker(kind, child.pid), input, ms, signal);
}

type WorkerProcess = ReturnType<typeof launch>;
type TransferTarget = Pick<WorkerProcess, 'kill' | 'exited' | 'signalCode' | 'exitCode'> & {
  stdin: Pick<WorkerProcess['stdin'], 'write' | 'end'>;
};

export async function transferToWorker<T extends TransferTarget>(child: T, approval: Promise<void>, input: Buffer, ms: number, signal?: AbortSignal) {
  const cancel = () => child.kill('SIGKILL');
  try {
    // Cancellation during the identity check must not invalidate the PID
    // Desktop is inspecting. Leave the pipe empty until the decision arrives.
    await approval;
    signal?.throwIfAborted();
    const stop = awakeTimeout(cancel, ms);
    void child.exited.then(stop, stop);
    signal?.addEventListener('abort', cancel, { once: true });
    if (child.exitCode !== null || child.signalCode !== null) return invalid();
    if (await child.stdin.write(input) !== input.length) return invalid();
    await child.stdin.end();
    return child;
  } catch (error) {
    cancel();
    await child.exited;
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
