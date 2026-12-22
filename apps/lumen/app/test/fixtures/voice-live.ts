import type { LiveCallbacks, LiveConnector, LiveMessage, LiveOptions } from '../../src/voice/gemini-live';
import type { LiveEvent } from '../../src/voice/types';

/** Stands in for Google's side of one Gemini Live connection. */
export function fakeLive(options: { hold?: boolean; reject?: Error } = {}) {
  const calls: LiveOptions[] = [];
  const sent: string[] = [];
  let callbacks: LiveCallbacks | undefined;
  let accept = () => {};
  const held = new Promise<void>((resolve) => { accept = resolve; });
  const state = { closed: 0, muted: 0 };
  const connect: LiveConnector = async (given, handlers) => {
    calls.push(given);
    callbacks = handlers;
    if (options.hold) await held;
    if (options.reject) throw options.reject;
    return {
      sendAudio: (data) => { sent.push(data); },
      endAudio: () => { state.muted += 1; },
      close: () => { state.closed += 1; },
    };
  };
  return {
    connect, calls, sent, state, accept,
    say: (message: LiveMessage) => callbacks!.onMessage(message),
    drop: (code?: string) => callbacks!.onClose(code),
  };
}

/** Reads the events of a live response one at a time. */
export function eventReader(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    async next(): Promise<LiveEvent | undefined> {
      for (;;) {
        const end = buffer.indexOf('\n');
        if (end >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          return JSON.parse(line) as LiveEvent;
        }
        const { value, done } = await reader.read();
        if (done) return undefined;
        buffer += decoder.decode(value, { stream: true });
      }
    },
    cancel: () => reader.cancel(),
  };
}

export const pcm = (bytes: number) => Buffer.alloc(bytes, 1).toString('base64');
