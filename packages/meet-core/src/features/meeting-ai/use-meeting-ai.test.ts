// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  client: { removeQueries: vi.fn() },
  update: vi.fn(),
  upload: vi.fn(),
  stop: vi.fn(),
  refetch: vi.fn(),
  onChunk: null as
    | null
    | ((
        audio: Blob,
        seconds: number,
        source?: {
          accountId?: string;
          participantId?: string;
          kind: 'microphone' | 'shared_audio';
        }
      ) => void),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetAiState: vi.fn(),
  updateMeetAiSession: mocks.update,
  uploadMeetAiChunk: mocks.upload,
}));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserHiddenWorkspaces: vi.fn(),
  updateCurrentUserHiddenWorkspace: vi.fn(),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mocks.client,
  useQuery: () => ({ data: { sessions: [] }, refetch: mocks.refetch }),
  useMutation: ({ mutationFn }: { mutationFn: unknown }) => ({
    mutateAsync: mutationFn,
  }),
}));
vi.mock('./audio', () => ({
  MeetAudioCapture: class {
    constructor(callback: NonNullable<typeof mocks.onChunk>) {
      // Real capture attributes every clip to an account.
      mocks.onChunk = (audio, seconds, source) =>
        callback(
          audio,
          seconds,
          source ?? {
            accountId: 'acct',
            participantId: 'device',
            kind: 'microphone',
          }
        );
    }
    async start() {}
    update() {}
    discardSources() {}
    dispose() {}
    stop = mocks.stop;
  },
}));

import type { RoomCaptureGrant } from './room-capture-grant';
import { useMeetingAi } from './use-meeting-ai';

function useRoomMeetingAi(workspaceId: string, meetingId: string) {
  return useMeetingAi(
    workspaceId,
    meetingId,
    [],
    true,
    true,
    undefined,
    roomConsent()
  );
}

let approvedGrant: RoomCaptureGrant | undefined;
function roomConsent() {
  approvedGrant ??= {
    sessionId: 'session',
    participantIds: ['device'],
    deadline: performance.now() + 4 * 60 * 60_000,
    revision: 1,
    requestedAt: performance.now(),
  };
  return { consentReady: true, captureGrant: approvedGrant };
}

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  approvedGrant = undefined;
  vi.resetAllMocks();
  mocks.update.mockResolvedValue({ sessionId: 'session' });
  mocks.upload.mockResolvedValue({ status: 'completed' });
  mocks.stop.mockResolvedValue(true);
});

it('marks a missing final flush as incomplete', async () => {
  mocks.stop.mockResolvedValue(false);
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  await act(() => hook.result.current.finish());
  expect(mocks.update).toHaveBeenLastCalledWith('workspace', 'meeting', {
    action: 'finish',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    sessionId: 'session',
    expectedChunks: 0,
    captureIncomplete: true,
  });
  hook.unmount();
});

it('drains queued uploads and finalizes when capture overloads', async () => {
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  await act(async () => {
    for (let index = 0; index < 61; index++)
      mocks.onChunk?.(new Blob(['audio']), index * 10);
  });
  await waitFor(() =>
    expect(mocks.update).toHaveBeenLastCalledWith('workspace', 'meeting', {
      action: 'finish',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      sessionId: 'session',
      expectedChunks: 1,
      captureIncomplete: true,
    })
  );
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.ownsSession).toBe(false);
  hook.unmount();
});

it('waits for an in-flight start before stopping its new session', async () => {
  let resolveStart!: (value: { sessionId: string }) => void;
  mocks.update.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveStart = resolve;
    })
  );
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(async () => {
    const started = hook.result.current.start();
    await Promise.resolve();
    const finished = hook.result.current.finish();
    resolveStart({ sessionId: 'session' });
    await Promise.all([started, finished]);
  });
  expect(mocks.update).toHaveBeenLastCalledWith('workspace', 'meeting', {
    action: 'finish',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    sessionId: 'session',
    expectedChunks: 0,
    captureIncomplete: true,
  });
  expect(hook.result.current.ownsSession).toBe(false);
  hook.unmount();
});

it('counts simultaneous sources as one upload window and drops the final buffer on Stop', async () => {
  vi.useFakeTimers();
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  await act(async () => {
    for (let index = 0; index < 12; index++)
      mocks.onChunk?.(new Blob(['audio']), 0);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  const data = mocks.upload.mock.calls[0]?.[2] as FormData;
  expect(JSON.parse(String(data.get('sources')))).toHaveLength(12);
  for (let index = 0; index < 12; index++) {
    const audio = data.get(`audio_${index}`);
    expect(audio).toBeInstanceOf(File);
    if (!(audio instanceof File)) throw new Error('Expected binary audio');
    expect(audio.name).toBe(`source-${index}.wav`);
    expect(audio.size).toBe(5);
  }
  await act(async () => {
    mocks.onChunk?.(new Blob(['final']), 10);
    await hook.result.current.finish();
  });
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  expect(mocks.update).toHaveBeenLastCalledWith(
    'workspace',
    'meeting',
    expect.objectContaining({
      action: 'finish',
      expectedChunks: 1,
      captureIncomplete: true,
    })
  );
  hook.unmount();
});
it('finishes before the wall-clock server expiry even when there is no speech', async () => {
  vi.useFakeTimers();
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000 - 15_000);
  });
  expect(mocks.update).toHaveBeenLastCalledWith(
    'workspace',
    'meeting',
    expect.objectContaining({
      action: 'finish',
      expectedChunks: 0,
      captureIncomplete: true,
    })
  );
  expect(hook.result.current.capturing).toBe(false);
  hook.unmount();
});

it('drops expired buffered audio and keeps sending fresh captures', async () => {
  vi.useFakeTimers();
  let release!: (value: { status: string }) => void;
  mocks.upload.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  await act(async () => {
    mocks.onChunk?.(new Blob(['first']), 0);
    await vi.advanceTimersByTimeAsync(10_100);
    mocks.onChunk?.(new Blob(['second']), 10);
    await vi.advanceTimersByTimeAsync(10_000);
    // Wall time advances while the prior upload occupies the queue.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    release({ status: 'completed' });
    await Promise.resolve();
    mocks.onChunk?.(new Blob(['fresh']), 380);
    await vi.advanceTimersByTimeAsync(10_000);
  });
  await act(() => hook.result.current.finish());
  expect(
    mocks.upload.mock.calls.map((call) => call[2].get('sequence'))
  ).toEqual(['0', '2']);
  expect(mocks.update).toHaveBeenLastCalledWith(
    'workspace',
    'meeting',
    expect.objectContaining({ captureIncomplete: true, expectedChunks: 3 })
  );
  hook.unmount();
});

it('allows the leave flow to drain before finalizing notes', async () => {
  let releaseStop!: () => void;
  let releaseUpload!: () => void;
  mocks.stop.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        releaseStop = () => {
          mocks.onChunk?.(new Blob(['final']), 0);
          resolve(true);
        };
      })
  );
  mocks.upload.mockImplementation(
    () =>
      new Promise<{ status: string }>((resolve) => {
        releaseUpload = () => resolve({ status: 'completed' });
      })
  );
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  let finished!: Promise<unknown>;
  await act(async () => {
    finished = hook.result.current
      .drainForLeave(5000)
      .then(() => hook.result.current.finish());
    await Promise.resolve();
  });
  expect(mocks.update).toHaveBeenCalledTimes(1);
  await act(async () => {
    releaseStop();
    await Promise.resolve();
  });
  await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
  expect(mocks.update).toHaveBeenCalledTimes(1);
  await act(async () => {
    releaseUpload();
    await finished;
  });
  expect(mocks.update).toHaveBeenLastCalledWith(
    'workspace',
    'meeting',
    expect.objectContaining({
      action: 'finish',
      expectedChunks: 1,
      captureIncomplete: false,
    })
  );
  hook.unmount();
});

it('stops capture and reports the credit reason when billing refuses an upload', async () => {
  vi.useFakeTimers();
  mocks.upload.mockRejectedValue(
    Object.assign(new Error('AI credits unavailable'), {
      status: 402,
      code: 'MEET_AI_CREDITS_DAILY_LIMIT',
    })
  );
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  await act(async () => {
    mocks.onChunk?.(new Blob(['audio']), 1);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(hook.result.current.creditFailure).toBe('credits_daily_limit');
  expect(hook.result.current.captureError).toBe(true);
  expect(hook.result.current.capturing).toBe(false);
  // A refusal is final: no retry loop, and later speech is not queued.
  await act(async () => {
    mocks.onChunk?.(new Blob(['later']), 12);
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  expect(mocks.update).toHaveBeenLastCalledWith(
    'workspace',
    'meeting',
    expect.objectContaining({ action: 'finish', captureIncomplete: true })
  );
  hook.unmount();
});

it.each(['auto', 'vi', 'en', 'vi+en'] as const)(
  'uploads normal capture with %s hints and meeting title',
  async (language) => {
    vi.useFakeTimers();
    const hook = renderHook(
      () =>
        useMeetingAi('workspace', 'meeting', [], true, true, 'actor-a', {
          ...roomConsent(),
          language,
          title: '  Planning meeting  ',
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(WorkspaceVisibilityProvider, {
            actorId: 'actor-a',
            children,
          }),
      }
    );
    await act(() => hook.result.current.start());
    await act(async () => {
      mocks.onChunk?.(new Blob(['speech']), 0);
      await vi.advanceTimersByTimeAsync(10_100);
      await hook.result.current.finish();
    });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    const data = mocks.upload.mock.calls[0]![2];
    expect(data.get('language')).toBe(language);
    expect(data.get('context')).toBe('Planning meeting');
    expect(data.get('glossary')).toBe('');
    hook.unmount();
  }
);

it('returns the finish response so its notices reach the caller', async () => {
  const hook = renderHook(() => useMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  const response = { sessionId: 'earlier', notices: ['model_fallback_used'] };
  mocks.update.mockResolvedValue(response);
  let result: unknown;
  await act(async () => {
    result = await hook.result.current.finish('earlier');
  });
  expect(result).toBe(response);
  hook.unmount();
});

it('cuts off an undelivered leave tail and tells the server notes are incomplete', async () => {
  vi.useFakeTimers();
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  const stuck = new Promise<{ status: string }>(() => {});
  mocks.upload.mockReturnValue(stuck);
  await act(async () => {
    mocks.onChunk?.(new Blob(['audio']), 0);
  });

  await act(async () => {
    const drained = hook.result.current.drainForLeave(100);
    await vi.advanceTimersByTimeAsync(100);
    await drained;
  });
  expect(mocks.stop).toHaveBeenCalledOnce();
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(mocks.upload.mock.calls[0]?.[4]?.aborted).toBe(true);
  await act(() => hook.result.current.finish());
  expect(mocks.update).toHaveBeenLastCalledWith(
    'workspace',
    'meeting',
    expect.objectContaining({ action: 'finish', captureIncomplete: true })
  );
  hook.unmount();
});

it('locks manual retry synchronously and keeps normal upload cadence', async () => {
  vi.useFakeTimers();
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  mocks.refetch.mockClear();
  let release!: () => void;
  mocks.refetch.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      release = resolve;
    })
  );
  await act(async () => {
    mocks.onChunk?.(new Blob(['buffered']), 0);
    const first = hook.result.current.retryTranscription();
    await hook.result.current.retryTranscription();
    expect(mocks.refetch).toHaveBeenCalledOnce();
    release();
    await first;
    await hook.result.current.retryTranscription();
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  expect(hook.result.current.retryBlocked).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(hook.result.current.retryBlocked).toBe(false);
  await act(() => hook.result.current.retryTranscription());
  expect(mocks.refetch).toHaveBeenCalledTimes(2);
  hook.unmount();
});

it('drops batches at the pending byte limit and resumes when the queue drains', async () => {
  vi.useFakeTimers();
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  await act(() => hook.result.current.start());
  let release!: (result: { status: string }) => void;
  mocks.upload.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const clip = new Blob([new Uint8Array(480_000)]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_100);
    for (let window = 0; window < 5; window++) {
      for (let index = 0; index < 25; index++)
        mocks.onChunk?.(clip, window * 10);
      await vi.advanceTimersByTimeAsync(10_000);
    }
  });
  expect(hook.result.current.captureError).toBe(true);
  expect(hook.result.current.capturing).toBe(true);
  await act(async () => {
    release({ status: 'completed' });
    await vi.advanceTimersByTimeAsync(2000);
    mocks.onChunk?.(new Blob(['fresh']), 60);
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(mocks.upload.mock.calls.at(-1)?.[2].get('sequence')).toBe('4');
  hook.unmount();
});

it('does not schedule a cooldown after unmounting during manual retry', async () => {
  vi.useFakeTimers();
  const hook = renderHook(() => useRoomMeetingAi('workspace', 'meeting'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(WorkspaceVisibilityProvider, {
        actorId: 'actor-a',
        children,
      }),
  });
  let release!: () => void;
  mocks.refetch.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      release = resolve;
    })
  );
  let retry!: Promise<void>;
  act(() => {
    retry = hook.result.current.retryTranscription();
  });
  expect(mocks.refetch).toHaveBeenCalledOnce();
  hook.unmount();
  const timers = vi.getTimerCount();
  release();
  await retry;
  expect(vi.getTimerCount()).toBe(timers);
});
