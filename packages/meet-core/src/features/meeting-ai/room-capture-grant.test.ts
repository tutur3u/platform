import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import {
  readRoomCaptureGrant,
  stampRoomCaptureResponse,
} from './room-capture-grant';

afterEach(() => vi.useRealTimers());

it('uses the request clock and rejects expired, cached and superseded grants', () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  const requestedAt = performance.now();
  const payload = {
    captureGrant: {
      sessionId: '00000000-0000-4000-8000-000000000001',
      revision: 3,
      participantIds: ['speaker'],
      remainingMs: 8000,
    },
  };
  vi.advanceTimersByTime(2000);
  vi.setSystemTime(new Date('2070-01-01T00:00:00Z'));
  const response = stampRoomCaptureResponse(payload, requestedAt);
  expect(
    readRoomCaptureGrant(response, { requestedAt, revision: 3 })
  ).toMatchObject({ deadline: requestedAt + 8000, revision: 3 });
  expect(
    readRoomCaptureGrant(response, {
      requestedAt: requestedAt + 1,
      revision: 3,
    })
  ).toBeUndefined();
  expect(
    readRoomCaptureGrant(response, { requestedAt, revision: 4 })
  ).toBeUndefined();
  vi.advanceTimersByTime(6000);
  expect(
    readRoomCaptureGrant(response, { requestedAt, revision: 3 })
  ).toBeUndefined();
});

it.each(['meet', 'parley'])(
  'stops the %s worklet when the lease ends before stop arrives',
  (app) => {
    const messages: unknown[] = [];
    let makeWorklet:
      | ((end: number) => {
          offset: number;
          process(input: unknown, outputs: unknown): void;
          port: { onmessage(input: unknown): void };
        })
      | undefined;
    const context = createContext({
      currentFrame: 0,
      sampleRate: 16_000,
      AudioWorkletProcessor: class {
        port = { postMessage: (message: unknown) => messages.push(message) };
      },
      registerProcessor: (
        _name: string,
        ctor: new (
          options: object
        ) => ReturnType<NonNullable<typeof makeWorklet>>
      ) => {
        makeWorklet = (expiresFrame) =>
          new ctor({ processorOptions: { expiresFrame } });
      },
    });
    const file = new URL(
      `../../../../../apps/${app}/public/meet-audio-processor.js`,
      import.meta.url
    );
    runInContext(readFileSync(file, 'utf8'), context);
    const worklet = makeWorklet!(16_000);
    const frames = [[new Float32Array(128).fill(0.25)]];
    worklet.process(frames, []);
    expect(worklet.offset).toBe(128);
    context.currentFrame = 15_950;
    worklet.process(frames, []);
    context.currentFrame = 16_000;
    worklet.process(frames, []);
    expect(worklet.offset).toBe(0);
    worklet.port.onmessage({ data: 'flush' });
    expect(messages).toEqual([{ flushed: true }]);
    worklet.port.onmessage({ data: 'discard' });
    worklet.process(frames, []);
    expect(worklet.offset).toBe(0);
  }
);
