import { LAUNCHER, readGuestStream } from '../container-run';
import type { CaseInput, CaseRun } from './job';

const IDLE_TIMEOUT_MS = 15_000;
// Two 16 KiB streams, at most three bytes per replaced byte and six characters
// per escaped code unit, plus the fixed fields.
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_STREAM_CHARS = 16 * 1024;
export const START_ALLOWANCE_MS = 60_000;
// The launcher ends a program after 10 seconds; the rest is for building and
// tearing down the sandbox around it.
export const CASE_ALLOWANCE_MS = 18_000;

export class MachineFault extends Error {}

export function machineAllowanceMs(launches: number) {
  return START_ALLOWANCE_MS + launches * CASE_ALLOWANCE_MS;
}

function parseCaseRun(text: string): CaseRun {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object')
    throw new MachineFault('Invalid judge launcher response');
  const { exitCode, outcome, stdout, stderr, durationMs } = value as Record<
    string,
    unknown
  >;
  if (outcome === 'sandbox_failed')
    throw new MachineFault('Judge sandbox could not be built');
  if (
    typeof exitCode !== 'number' ||
    !Number.isInteger(exitCode) ||
    exitCode < 0 ||
    exitCode > 255 ||
    (outcome !== 'exited' &&
      outcome !== 'timeout' &&
      outcome !== 'output_limit') ||
    typeof stdout !== 'string' ||
    stdout.length > MAX_STREAM_CHARS ||
    typeof stderr !== 'string' ||
    stderr.length > MAX_STREAM_CHARS ||
    typeof durationMs !== 'number' ||
    !Number.isInteger(durationMs) ||
    durationMs < 0
  ) {
    throw new MachineFault('Invalid judge launcher response');
  }
  return { exitCode, outcome, stdout, stderr, durationMs };
}

/**
 * Starts one machine, lends it to `work`, and always destroys it. Returns only
 * after the teardown is confirmed. Any way of not getting an answer from the
 * launcher is a fault of this service, never a wrong answer.
 */
export async function withFreshMachine<T>(
  container: Container,
  deadline: number,
  signal: AbortSignal,
  work: (launch: (input: CaseInput) => Promise<CaseRun>) => Promise<T>
): Promise<T> {
  if (container.running) throw new MachineFault('Judge machine is not clean');
  const image = container.images.toolchain;
  if (!image || signal.aborted || Date.now() >= deadline)
    throw new MachineFault('Judge image unavailable or deadline passed');
  const expiry = Promise.withResolvers<never>();
  expiry.promise.catch(() => {});
  const stop = () => expiry.reject(new MachineFault('Judge machine stopped'));
  const timer = setTimeout(stop, Math.max(0, deadline - Date.now()));
  signal.addEventListener('abort', stop, { once: true });
  let first = true;

  async function launch(input: CaseInput): Promise<CaseRun> {
    const allowance = CASE_ALLOWANCE_MS + (first ? START_ALLOWANCE_MS : 0);
    first = false;
    if (signal.aborted || Date.now() >= deadline)
      throw new MachineFault('Judge machine stopped');
    const late = Promise.withResolvers<never>();
    const caseTimer = setTimeout(
      () => late.reject(new MachineFault('Judge launcher did not answer')),
      allowance
    );
    const execution = (async () => {
      const process = await container.exec(LAUNCHER, {
        user: '0:0',
        stdin: new Blob([JSON.stringify(input)]).stream(),
        stderr: 'ignore',
      });
      const [output, exitCode] = await Promise.all([
        readGuestStream(process.stdout, MAX_RESPONSE_BYTES),
        process.exitCode,
      ]);
      if (exitCode !== 0) throw new MachineFault('Judge launcher failed');
      return parseCaseRun(output);
    })();
    // Destroying the machine rejects the losing branch.
    execution.catch(() => {});
    try {
      return await Promise.race([execution, late.promise, expiry.promise]);
    } finally {
      clearTimeout(caseTimer);
    }
  }

  let result: T;
  try {
    container.start({
      image,
      enableInternet: false,
      instance: 'standard-1',
    });
    await Promise.race([
      container.setInactivityTimeout(IDLE_TIMEOUT_MS),
      expiry.promise,
    ]);
    result = await work(launch);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    if (container.running) await container.destroy();
  }
  if (container.running) throw new MachineFault('Judge teardown unconfirmed');
  return result;
}
