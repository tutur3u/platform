import { vi } from 'vitest';
import { encodeSfuPcm } from './sfu-pcm';

export type FakeMediaSocket = {
  accept: () => void;
  close: ReturnType<typeof vi.fn>;
  binaryType: string;
  /** The client end the upgrade response must hand back. */
  client: object;
  addEventListener: (type: string, fn: (event?: unknown) => void) => void;
  emit: (type: 'close' | 'error' | 'message', event?: unknown) => void;
};

export type MediaUpgrade = { status?: number; webSocket?: unknown };

/**
 * Stands in for the Workers WebSocketPair and the 101 upgrade response, which
 * Node's Response rejects. Each upgrade's original status and client socket
 * are recorded before the response is adapted, so tests can still check them.
 */
export async function withMediaSockets(
  run: (
    next: () => FakeMediaSocket,
    lastUpgrade: () => MediaUpgrade | undefined
  ) => Promise<void>
) {
  const OriginalResponse = globalThis.Response;
  const OriginalWebSocketPair = (globalThis as { WebSocketPair?: unknown })
    .WebSocketPair;
  let active: FakeMediaSocket | undefined;
  let upgrade: MediaUpgrade | undefined;
  const next = (): FakeMediaSocket => {
    const listeners = new Map<string, Array<(event?: unknown) => void>>();
    const socket: FakeMediaSocket = {
      accept: vi.fn(),
      close: vi.fn(),
      binaryType: '',
      client: {},
      addEventListener: (type, fn) => {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      },
      emit: (type, event) => {
        for (const fn of listeners.get(type) ?? []) fn(event);
      },
    };
    active = socket;
    upgrade = undefined;
    return socket;
  };
  Object.assign(globalThis, {
    Response: class extends OriginalResponse {
      constructor(
        body?: BodyInit | null,
        init?: ResponseInit & { webSocket?: unknown }
      ) {
        if (init?.webSocket !== undefined || init?.status === 101)
          upgrade = { status: init.status, webSocket: init.webSocket };
        super(body, init?.status === 101 ? { ...init, status: 200 } : init);
      }
    },
    WebSocketPair: class {
      0 = active?.client;
      1 = active;
    },
  });
  try {
    await run(next, () => upgrade);
  } finally {
    Object.assign(globalThis, {
      Response: OriginalResponse,
      WebSocketPair: OriginalWebSocketPair,
    });
  }
}

/** One SFU packet of loud 48 kHz stereo PCM, which counts as speech. */
export function speechFrame() {
  const samples = new Int16Array(1920).fill(2000);
  return encodeSfuPcm(new Uint8Array(samples.buffer)).slice().buffer;
}
