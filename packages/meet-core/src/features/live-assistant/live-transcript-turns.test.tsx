// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLiveAssistant } from './use-live-assistant';

vi.mock('@tuturuuu/internal-api', () => ({
  controlMeetLive: vi.fn(async () => ({
    sessionId: 'session',
    token: 'test',
    ownerId: 'synthetic-owner',
  })),
  reviewMeetLiveTool: vi.fn(),
}));
vi.mock('../call/components/playback-volume', () => ({
  MIRA_VOLUME_ID: 'mira',
  usePlaybackVolume: () => 1,
}));
vi.mock('./audio', () => ({
  LiveAudioPlayer: class {
    setVolume = vi.fn();
    unlock = async () => {};
    play = vi.fn();
    interrupt = vi.fn();
    close = vi.fn();
  },
  captureLiveAudio: async () => ({ dispose: vi.fn(), update: vi.fn() }),
}));
class Socket {
  static OPEN = 1;
  static current: Socket;
  readyState = 1;
  bufferedAmount = 0;
  onclose?: (event: { code: number }) => void;
  onmessage?: (event: { data: string }) => void;
  send = vi.fn();
  close = vi.fn();
  constructor() {
    Socket.current = this;
    queueMicrotask(() => this.receive({ type: 'state', state: 'listening' }));
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function startSession() {
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
  });
  const hook = renderHook(() =>
    useLiveAssistant('meeting', '', { streams: [], microphoneEnabled: false })
  );
  await act(() => hook.result.current.start('personal', [], ''));
  return hook;
}
const delta = (role: 'user' | 'assistant', text: string) => ({
  type: 'transcript',
  role,
  text,
});
const finished = (role: 'user' | 'assistant') => ({
  type: 'transcript',
  role,
  text: '',
  finished: true,
});
const texts = (transcript: ReadonlyArray<{ role: string; text: string }>) =>
  transcript.map(({ role, text }) => `${role}:${text}`);

it('streams a reply into one turn and keeps it as one turn once it finishes', async () => {
  const { result } = await startSession();
  act(() => {
    Socket.current.receive(delta('user', 'What is Pro?'));
    Socket.current.receive(delta('assistant', '"Pro" có thể'));
    Socket.current.receive(delta('assistant', ' là tiền tố.'));
  });
  expect(texts(result.current.transcript)).toEqual([
    'user:What is Pro?',
    'assistant:"Pro" có thể là tiền tố.',
  ]);
  act(() => {
    Socket.current.receive(finished('user'));
    Socket.current.receive(finished('assistant'));
  });
  expect(texts(result.current.transcript)).toEqual([
    'user:What is Pro?',
    'assistant:"Pro" có thể là tiền tố.',
  ]);
});

it('starts a new turn for the next reply instead of appending to a finished one', async () => {
  const { result } = await startSession();
  act(() => {
    Socket.current.receive(delta('assistant', 'First answer.'));
    Socket.current.receive(finished('assistant'));
    Socket.current.receive(delta('assistant', 'Second answer.'));
  });
  expect(texts(result.current.transcript)).toEqual([
    'assistant:First answer.',
    'assistant:Second answer.',
  ]);
});

it('shows typed live input as its own turn before the reply it prompts', async () => {
  const { result } = await startSession();
  act(() => {
    Socket.current.receive(delta('assistant', 'Hello.'));
    Socket.current.receive(finished('assistant'));
  });
  act(() => {
    result.current.send({ type: 'text', text: 'bro' });
  });
  expect(Socket.current.send).toHaveBeenCalledWith(
    JSON.stringify({ type: 'text', text: 'bro' })
  );
  act(() => Socket.current.receive(delta('assistant', 'Yes?')));
  expect(texts(result.current.transcript)).toEqual([
    'assistant:Hello.',
    'user:bro',
    'assistant:Yes?',
  ]);
});

it('closes replayed turns so a reconnect never extends an archived one', async () => {
  const { result } = await startSession();
  act(() =>
    Socket.current.receive({
      type: 'history',
      turns: [
        { role: 'user', text: 'Earlier question', at: '2026-12-04T10:00:00Z' },
        {
          role: 'assistant',
          text: 'Earlier answer.',
          at: '2026-12-04T10:00:05Z',
        },
      ],
    })
  );
  act(() => Socket.current.receive(delta('assistant', 'New answer.')));
  expect(texts(result.current.transcript)).toEqual([
    'user:Earlier question',
    'assistant:Earlier answer.',
    'assistant:New answer.',
  ]);
  expect(result.current.transcript[1]?.at).toBe(
    Date.parse('2026-12-04T10:00:05Z')
  );
  expect(result.current.transcript[2]?.at).toBeGreaterThan(
    result.current.transcript[1]!.at
  );
});

it('keeps new turns after replayed ones when the server clock runs ahead', async () => {
  const { result } = await startSession();
  const now = Date.now();
  const ahead = (ms: number) => new Date(now + 3_600_000 + ms).toISOString();
  act(() =>
    Socket.current.receive({
      type: 'history',
      turns: [
        { role: 'user', text: 'Replayed question', at: ahead(0) },
        { role: 'assistant', text: 'Replayed answer.', at: ahead(5000) },
      ],
    })
  );
  const [question, answer] = result.current.transcript;
  // Shifted together: the gap is kept and the newest is not in the future.
  expect(answer!.at - question!.at).toBe(5000);
  expect(answer!.at).toBeLessThanOrEqual(Date.now());
  act(() => {
    result.current.send({ type: 'text', text: 'Typed now' });
    Socket.current.receive(delta('assistant', 'Fresh answer.'));
  });
  expect(texts(result.current.transcript)).toEqual([
    'user:Replayed question',
    'assistant:Replayed answer.',
    'user:Typed now',
    'assistant:Fresh answer.',
  ]);
  const times = result.current.transcript.map((turn) => turn.at);
  expect([...times].sort((a, b) => a - b)).toEqual(times);
  expect(new Set(times.slice(1)).size).toBe(times.length - 1);
});
