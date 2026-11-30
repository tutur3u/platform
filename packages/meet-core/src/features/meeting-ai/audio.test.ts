import {
  MEET_AUDIO_CLIP_MAX_BYTES,
  MEET_AUDIO_SINGLE_REQUEST_MAX_BYTES,
} from '@tuturuuu/ai/meetings/audio-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeMeetWav, MeetAudioCapture } from './audio';

describe('meeting PCM transport', () => {
  it('encodes a self-contained mono 16 kHz WAV for every chunk', async () => {
    const blob = encodeMeetWav(new Float32Array([0, 1, -1, 2]));
    const bytes = await blob.arrayBuffer();
    const view = new DataView(bytes);
    expect(blob.type).toBe('audio/wav');
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF');
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(32767);
    expect(view.getInt16(48, true)).toBe(-32767);
    expect(view.getInt16(50, true)).toBe(32767);
  });
});

describe('participant capture lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  function setup(ack = true) {
    vi.useFakeTimers();
    const nodes: Array<{
      port: {
        onmessage:
          | ((event: {
              data: { samples?: Float32Array; flushed?: boolean };
            }) => void)
          | null;
        postMessage: (message: unknown) => void;
      };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    const context = {
      sampleRate: 16000,
      currentTime: 0,
      state: 'running',
      destination: {},
      audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
      createGain: () => ({
        gain: { value: 0 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      }),
      createMediaStreamSource: () => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
      }),
      resume: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          Object.assign(this, context);
        }
      }
    );
    vi.stubGlobal(
      'MediaStream',
      class {
        constructor(private tracks: unknown[]) {}
        getAudioTracks() {
          return this.tracks;
        }
      }
    );
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        constructor() {
          const node: (typeof nodes)[number] = {
            connect: vi.fn(),
            disconnect: vi.fn(),
            port: {
              onmessage: null,
              postMessage: (message) => {
                if (ack && message === 'flush') {
                  node.port.onmessage?.({
                    data: { samples: new Float32Array([0.5]) },
                  });
                  node.port.onmessage?.({ data: { flushed: true } });
                }
              },
            },
          };
          nodes.push(node);
          Object.assign(this, node);
        }
      }
    );
    const stream = (id: string) =>
      new MediaStream([
        {
          id,
          readyState: 'live',
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        } as unknown as MediaStreamTrack,
      ]);
    return { nodes, stream, context };
  }
  it('skips silence but uploads quiet brief speech without shifting its timestamp', async () => {
    const { nodes, stream } = setup();
    const chunk = vi.fn();
    const capture = new MeetAudioCapture(chunk);
    await capture.start();
    capture.update([{ stream: stream('quiet'), kind: 'microphone' }], 8_000);
    const silence = new Float32Array(160000);
    const speech = silence.slice();
    for (let i = 159680; i < speech.length; i++)
      speech[i] = 0.002 * Math.sin((i * Math.PI) / 8);
    nodes[0]!.port.onmessage?.({ data: { samples: silence } });
    expect(chunk).not.toHaveBeenCalled();
    nodes[0]!.port.onmessage?.({ data: { samples: speech } });
    expect(chunk).toHaveBeenCalledTimes(1);
    expect(chunk.mock.calls[0]![1]).toBe(10);
    expect(chunk.mock.calls[0]![0].size).toBe(320044);
    capture.dispose();
  });
  it('splits oversized worklet audio into valid WAV clips with multipart headroom', async () => {
    const { nodes, stream } = setup();
    const chunks: Array<{ audio: Blob; start: number }> = [];
    const capture = new MeetAudioCapture((audio, start) =>
      chunks.push({ audio, start })
    );
    await capture.start();
    capture.update([{ stream: stream('long'), kind: 'microphone' }], 8_000);
    nodes[0]!.port.onmessage?.({
      data: { samples: new Float32Array(500_000).fill(0.5) },
    });
    expect(chunks.map(({ start }) => start)).toEqual([0, 15, 30]);
    let pcmBytes = 0;
    for (const { audio } of chunks) {
      expect(audio.size).toBeLessThanOrEqual(MEET_AUDIO_CLIP_MAX_BYTES);
      const wav = new DataView(await audio.arrayBuffer());
      const length = wav.getUint32(40, true);
      expect(length).toBe(audio.size - 44);
      pcmBytes += length;

      const form = new FormData();
      form.set('audio', audio, 'source.wav');
      form.set('context', 'ậ'.repeat(400));
      form.set('glossary', 'ậ'.repeat(800));
      const body = await new Response(form).arrayBuffer();
      expect(body.byteLength).toBeLessThan(MEET_AUDIO_SINGLE_REQUEST_MAX_BYTES);
    }
    expect(pcmBytes).toBe(1_000_000);
    capture.dispose();
  });
  it('keeps simultaneous sources separate and flushes their final audio on stop', async () => {
    const { nodes, stream, context } = setup();
    const chunk = vi.fn();
    const capture = new MeetAudioCapture(chunk);
    await capture.start();
    const a = {
      stream: stream('a'),
      accountId: 'alice',
      kind: 'microphone' as const,
    };
    const b = {
      stream: stream('b'),
      accountId: 'bob',
      kind: 'shared_audio' as const,
    };
    capture.update([a, b], 8_000);
    nodes[0]!.port.onmessage?.({
      data: { samples: new Float32Array(16000).fill(0.1) },
    });
    nodes[1]!.port.onmessage?.({
      data: { samples: new Float32Array(16000).fill(0.2) },
    });
    expect(chunk.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      [0, { accountId: 'alice', kind: 'microphone' }],
      [0, { accountId: 'bob', kind: 'shared_audio' }],
    ]);
    capture.update([a, b], 8_000);
    expect(nodes).toHaveLength(2);
    expect(await capture.stop()).toBe(true);
    expect(chunk).toHaveBeenCalledTimes(4);
    expect(context.close).toHaveBeenCalled();
  });
  it('discards removed sources without asking their worklets to flush', async () => {
    const { nodes, stream } = setup(false);
    const chunk = vi.fn();
    const capture = new MeetAudioCapture(chunk);
    await capture.start();
    capture.update([{ stream: stream('a'), kind: 'microphone' }], 8_000);
    capture.update([], 8_000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await capture.stop()).toBe(true);
    expect(nodes[0]!.port.onmessage).toBeNull();
    expect(chunk).not.toHaveBeenCalled();
  });
  it('ignores a previously queued worklet message after discarding its taps', async () => {
    const { nodes, stream } = setup(false);
    const chunk = vi.fn();
    const capture = new MeetAudioCapture(chunk);
    await capture.start();
    const inputs = [{ stream: stream('a'), kind: 'microphone' as const }];
    capture.update(inputs, 8_000);
    const obsolete = nodes[0]!.port.onmessage!;
    capture.discardSources();
    capture.update(inputs, 8_000);
    const data = { samples: new Float32Array(16_000).fill(0.25) };
    obsolete({ data });
    expect(chunk).not.toHaveBeenCalled();
    nodes[1]!.port.onmessage?.({ data });
    expect(chunk).toHaveBeenCalledOnce();
    capture.dispose();
  });
  it('does not upload buffered audio after an unmount disposal', async () => {
    const { nodes, stream } = setup(false);
    const capture = new MeetAudioCapture(vi.fn());
    await capture.start();
    capture.update([{ stream: stream('a'), kind: 'microphone' }], 8_000);
    capture.update([], 8_000);
    capture.dispose();
    expect(nodes[0]!.port.onmessage).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
  });
});
