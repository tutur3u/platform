import { endWhenOffline, offlineClosings, refuseLmStudio, refuseOffline, untilOffline } from '../net/offline';
import { LumenError } from '../errors';
import { localErrorCode } from '../llm/local-errors';
import { type LinkState, readLink } from './runs-here';
import { DEFAULT_KEEP_MINUTES, type LoadSettings } from './model-options';

export interface MemoryEstimate {
  bytes: number;
  /** False when LM Studio's own memory limit would refuse the load. */
  allowed: boolean;
}

/** LM Studio's command line. Only it can set GPU offload and idle time, and estimate memory. */
export interface LmStudioCommand {
  available(): boolean;
  load(model: string, settings: LoadSettings, signal: AbortSignal): Promise<void>;
  estimate(model: string, settings: LoadSettings, signal: AbortSignal): Promise<MemoryEstimate | undefined>;
}

/** One of the parts LM Studio runs models with. */
export interface EngineRuntime { name: string; version: string; formats: string[]; selected: boolean }
export interface EngineUpdate { name: string; from: string; to: string }

export type Output = (args: string[], signal: AbortSignal) => Promise<{ code: number; text: string }>;

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
const MAX_OUTPUT = 256 * 1024;

function options(model: string, { contextLength, gpu }: LoadSettings) {
  if (!MODEL.test(model)) throw new LumenError('local_model_name');
  return ['load', model, '--yes',
    ...(contextLength ? ['--context-length', String(contextLength)] : []),
    ...(gpu === undefined ? [] : ['--gpu', gpu === 0 ? 'off' : gpu === 1 ? 'max' : String(gpu)])];
}

/** Reads the estimate LM Studio prints. It has no machine-readable form. */
export function parseEstimate(text: string): MemoryEstimate | undefined {
  const found = /Estimated Total Memory:\s*([\d.,]+)\s*([KMGT])i?B/i.exec(text);
  if (!found) return;
  const power = { K: 1, M: 2, G: 3, T: 4 }[found[2]!.toUpperCase() as 'K' | 'M' | 'G' | 'T'];
  const amount = Number(found[1]!.replaceAll(',', ''));
  if (!Number.isFinite(amount)) return;
  return { bytes: Math.round(amount * 1024 ** power), allowed: !/\b(?:fail|cannot|can't|not be loaded|exceed|insufficient)/i.test(text.slice(found.index)) };
}

const plain = (text: string) => text.replace(/\u001b\[[\d;]*m/g, '');

/** Reads the table `lms runtime ls` prints: name@version, a tick for the one in use, and the model formats. */
export function parseRuntimes(text: string): EngineRuntime[] {
  return plain(text).split(/\r?\n/).flatMap((line) => {
    const found = /^\s*([\w.-]{1,120})@(\d[\w.+-]{0,39})\s+(✓?)\s*([\w-]+(?:, *[\w-]+)*)?\s*$/.exec(line);
    return found ? [{ name: found[1]!, version: found[2]!, selected: found[3] === '✓', formats: found[4]?.split(/, */) ?? [] }] : [];
  });
}

/** Reads what `lms runtime update --dry-run` would do. Undefined when it says neither that nor that all is up to date. */
export function parseUpdates(text: string): EngineUpdate[] | undefined {
  const lines = plain(text).split(/\r?\n/);
  const updates = lines.flatMap((line) => {
    const found = /([\w.-]{1,120})\s+(\S.{0,60}?)\s+→\s+(\d[\w.+-]{0,39})\s*$/.exec(line);
    return found ? [{ name: found[1]!, from: found[2]!, to: found[3]! }] : [];
  });
  return updates.length || /up-to-date|No runtime extensions matched/i.test(plain(text)) ? updates : undefined;
}

export class LmsCommand implements LmStudioCommand {
  constructor(private readonly find: () => string | undefined, private readonly verify: (path: string, signal: AbortSignal) => Promise<boolean>,
    private readonly output: Output = commandOutput) {}

  available() {
    return this.find() !== undefined;
  }

  private async run(args: string[], asked: AbortSignal, begins?: () => void) {
    refuseLmStudio();
    const signal = untilOffline(asked);
    const path = this.find();
    if (!path || !(await this.verify(path, signal))) throw new LumenError('local_runtime_missing', 409);
    if (!asked.aborted) signal.throwIfAborted();
    begins?.();
    const said = await this.output([path, ...args], signal);
    // Ended by the switch, it did not fail by itself.
    if (!asked.aborted) signal.throwIfAborted();
    return said;
  }

  async load(model: string, settings: LoadSettings, signal: AbortSignal) {
    const keep = settings.keepMinutes ?? DEFAULT_KEEP_MINUTES;
    const { code, text } = await this.run([...options(model, settings), ...(keep ? ['--ttl', String(keep * 60)] : [])], signal);
    signal.throwIfAborted();
    if (code !== 0) throw new LumenError(localErrorCode(text.slice(-4_000)) ?? 'local_load_failed', 502);
  }

  async estimate(model: string, settings: LoadSettings, signal: AbortSignal) {
    const { code, text } = await this.run([...options(model, settings), '--estimate-only'], signal);
    return code === 0 ? parseEstimate(text) : undefined;
  }

  /** Whether another computer can do the work of the server at this port. With a port the command does not start LM Studio. */
  async link(port: string, signal: AbortSignal): Promise<LinkState> {
    const { code, text } = await this.run(['link', 'status', '--json', '--port', port], signal);
    return code === 0 ? readLink(text) : 'unknown';
  }

  async runtimes(signal: AbortSignal) {
    const { code, text } = await this.run(['runtime', 'ls'], signal);
    return code === 0 ? parseRuntimes(text) : undefined;
  }

  /** Changes nothing: it only asks what an update would bring. */
  async updates(signal: AbortSignal) {
    refuseOffline();
    const { code, text } = await this.run(['runtime', 'update', '--dry-run'], signal);
    const updates = code === 0 ? parseUpdates(text) : undefined;
    if (!updates) throw new LumenError('local_engine_check_failed', 502);
    return updates;
  }

  async update(signal: AbortSignal) {
    refuseOffline();
    let closings: number | undefined;
    // Once the command runs, LM Studio may go on with what it began, and the person has to know.
    const { code } = await this.run(['runtime', 'update', '--yes'], signal, () => { closings = offlineClosings(); })
      .catch((error) => { throw closings !== undefined && offlineClosings() !== closings ? new LumenError('offline_lmstudio_loads', 409) : error; });
    signal.throwIfAborted();
    if (code !== 0) throw new LumenError('local_engine_update_failed', 502);
  }
}

/** Ends with the command, or at once when the signal does: a helper it started may keep the output open for much longer. */
export async function commandOutput(args: string[], signal: AbortSignal): ReturnType<Output> {
  signal.throwIfAborted();
  const child = endWhenOffline(Bun.spawn(args, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', signal }));
  const readers = [child.stdout.getReader(), child.stderr.getReader()] as const;
  const read = async (reader: (typeof readers)[number]) => {
    const decoder = new TextDecoder();
    let text = '';
    // The progress bar repeats itself; the result is at the end.
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text;
      text = (text + decoder.decode(value, { stream: true })).slice(-MAX_OUTPUT);
    }
  };
  const stopped = Promise.withResolvers<{ code: number; text: string }>();
  const stop = () => {
    // Never a success, whatever the command itself said before.
    stopped.resolve({ code: 1, text: '' });
    for (const reader of readers) void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const whole = Promise.all([read(readers[0]), read(readers[1]), child.exited]).then(([out, problem, code]) => ({ code, text: `${out}\n${problem}` }));
    return await Promise.race([whole, stopped.promise]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
