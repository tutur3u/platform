import { CLI_EXIT, CliError } from '../cli-contracts';
import type { createWorkersApi, WorkerEvent } from './workers-api';

type TailSocket = Pick<
  WebSocket,
  'addEventListener' | 'removeEventListener' | 'binaryType' | 'close' | 'send'
>;

export type OpenTailSocket = (url: string, protocol: string) => TailSocket;

const TAIL_HOSTS = new Set([
  'tail.developers.workers.dev',
  'tail.deployments.workers.cloudflare.com',
]);
const MAX_FRAME_BYTES = 1024 * 1024;

function tailError(message: string) {
  return new CliError({
    code: 'INFRA_TAIL_FAILED',
    exitCode: CLI_EXIT.unavailable,
    message,
  });
}

function tailSocketUrl(value: unknown) {
  const url =
    typeof value === 'string' ? URL.canParse(value) && new URL(value) : false;
  if (
    !url ||
    url.protocol !== 'wss:' ||
    !TAIL_HOSTS.has(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  ) {
    throw tailError('Cloudflare returned an invalid tail WebSocket URL.');
  }
  return url.href;
}

function parseEvent(data: unknown): WorkerEvent {
  let text: string;
  if (typeof data === 'string' && Buffer.byteLength(data) <= MAX_FRAME_BYTES) {
    text = data;
  } else if (
    data instanceof ArrayBuffer &&
    data.byteLength <= MAX_FRAME_BYTES
  ) {
    text = new TextDecoder().decode(data);
  } else {
    throw tailError(
      'Cloudflare returned an unsupported or oversized tail frame.'
    );
  }
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw tailError('Cloudflare returned an invalid tail event.');
  }
  return value as WorkerEvent;
}

async function captureEvents(options: {
  url: string;
  openSocket: OpenTailSocket;
  signal: AbortSignal;
  maxEvents: number;
  onEvent: (event: WorkerEvent) => void;
}): Promise<number> {
  const { url, openSocket, signal, maxEvents, onEvent } = options;
  if (signal.aborted) return 0;

  let socket: TailSocket;
  try {
    socket = openSocket(url, 'trace-v1');
  } catch {
    throw tailError('Could not open the Cloudflare tail WebSocket.');
  }

  return new Promise((resolve, reject) => {
    let count = 0;

    function finish(error?: CliError) {
      signal.removeEventListener('abort', onAbort);
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
      socket.removeEventListener('error', onError);
      try {
        socket.close();
      } catch {
        error ??= tailError('Could not close the Cloudflare tail WebSocket.');
      }
      if (error) reject(error);
      else resolve(count);
    }

    function onAbort() {
      finish();
    }

    function onOpen() {
      try {
        socket.send(JSON.stringify({ debug: false }));
      } catch {
        finish(
          tailError('Could not initialize the Cloudflare tail WebSocket.')
        );
      }
    }

    function onMessage(event: MessageEvent<unknown>) {
      try {
        onEvent(parseEvent(event.data));
      } catch (error) {
        finish(
          error instanceof CliError
            ? error
            : tailError('Could not read a Cloudflare tail event.')
        );
        return;
      }
      count += 1;
      if (count >= maxEvents) finish();
    }

    function onClose(event: CloseEvent) {
      finish(
        event.wasClean
          ? undefined
          : tailError('The Cloudflare tail WebSocket closed unexpectedly.')
      );
    }

    function onError() {
      finish(tailError('The Cloudflare tail WebSocket reported an error.'));
    }

    socket.binaryType = 'arraybuffer';
    socket.addEventListener('open', onOpen);
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onClose);
    socket.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

export async function runWorkersTail(options: {
  api: ReturnType<typeof createWorkersApi>;
  script: string;
  duration: number;
  maxEvents: number;
  openSocket?: OpenTailSocket;
  signal?: AbortSignal;
  onEvent: (event: WorkerEvent) => void;
}) {
  const openSocket =
    options.openSocket ??
    (typeof WebSocket === 'function'
      ? (url: string, protocol: string) => new WebSocket(url, protocol)
      : undefined);
  if (!openSocket) {
    throw tailError(
      'Live tail requires Bun or Node.js with WebSocket support.'
    );
  }
  const stop = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, stop.signal])
    : stop.signal;
  let exitCode: number | undefined;
  const interrupt = () => {
    exitCode ??= 130;
    stop.abort();
  };
  const terminate = () => {
    exitCode ??= 143;
    stop.abort();
  };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    const count = await options.api.withTail(
      options.script,
      signal,
      async (url, redact) => {
        if (signal.aborted) return 0;
        const duration = new AbortController();
        const timer = setTimeout(
          () => duration.abort(),
          options.duration * 1000
        );
        try {
          return await captureEvents({
            url: tailSocketUrl(url),
            openSocket,
            signal: AbortSignal.any([signal, duration.signal]),
            maxEvents: options.maxEvents,
            onEvent: (event) => options.onEvent(redact(event)),
          });
        } finally {
          clearTimeout(timer);
        }
      }
    );
    return { count, exitCode };
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}
