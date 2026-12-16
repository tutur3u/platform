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
  updateTaps: vi.fn(),
  discardSources: vi.fn(),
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
    update = mocks.updateTaps;
    discardSources = mocks.discardSources;
    dispose() {}
    stop = mocks.stop;
  },
}));

import { invalidateRoomCapture } from './room-capture-events';
import { useMeetingAi } from './use-meeting-ai';

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.resetAllMocks();
  mocks.update.mockResolvedValue({ sessionId: 'session' });
  mocks.upload.mockResolvedValue({ status: 'completed' });
  mocks.stop.mockResolvedValue(true);
});

const grant = () => ({
  sessionId: 'session',
  participantIds: ['device'],
  deadline: performance.now() + 90_000,
  revision: 1,
  requestedAt: performance.now(),
});
const source = {
  stream: {} as MediaStream,
  accountId: 'acct',
  participantId: 'device',
  kind: 'microphone' as const,
};
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(WorkspaceVisibilityProvider, { actorId: 'actor-a', children });

it('keeps audio on the device while someone has not allowed the transcript', async () => {
  vi.useFakeTimers();
  let consentReady = false;
  const captureGrant = grant();
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        consentReady,
        captureGrant: consentReady ? captureGrant : undefined,
      }),
    { wrapper }
  );
  await act(() => hook.result.current.start());
  expect(mocks.updateTaps).not.toHaveBeenCalled();
  await act(async () => {
    mocks.onChunk?.(new Blob(['paused']), 0);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).not.toHaveBeenCalled();
  consentReady = true;
  hook.rerender();
  expect(mocks.updateTaps).toHaveBeenLastCalledWith(
    [source],
    expect.any(Number)
  );
  await act(async () => {
    mocks.onChunk?.(new Blob(['allowed']), 11);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.captureError).toBe(false);
  hook.unmount();
});

it('treats a room consent refusal as a pause, not a capture failure', async () => {
  vi.useFakeTimers();
  mocks.upload.mockRejectedValueOnce(
    Object.assign(new Error('consent'), {
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    })
  );
  const captureGrant = grant();
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        captureGrant,
        consentReady: true,
      }),
    { wrapper }
  );

  await act(() => hook.result.current.start());
  await act(async () => {
    mocks.onChunk?.(new Blob(['audio']), 1);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.captureError).toBe(false);
  expect(hook.result.current.capturing).toBe(true);
  hook.unmount();
});

it('reports the starting and finishing phases', async () => {
  let resolveStart!: (value: { sessionId: string }) => void;
  mocks.update.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveStart = resolve;
    })
  );
  const hook = renderHook(() => useMeetingAi('workspace', 'meeting'), {
    wrapper,
  });
  let started!: Promise<void>;
  act(() => {
    started = hook.result.current.start();
  });
  await waitFor(() => expect(hook.result.current.phase).toBe('starting'));
  await act(async () => {
    resolveStart({ sessionId: 'session' });
    await started;
  });
  expect(hook.result.current.phase).toBeNull();
  hook.unmount();
});

it('drops a window that began before everyone allowed, even if it arrives after', async () => {
  vi.useFakeTimers();
  let consentReady = false;
  const captureGrant = grant();
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        consentReady,
        captureGrant: consentReady ? captureGrant : undefined,
      }),
    { wrapper }
  );
  await act(() => hook.result.current.start());
  consentReady = true;
  hook.rerender();
  // Ten seconds of 16 kHz PCM16 audio that started while someone was undecided.
  const tenSeconds = new Blob([new Uint8Array(44 + 32_000 * 10)]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
    mocks.onChunk?.(tenSeconds, 0);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).not.toHaveBeenCalled();
  hook.unmount();
});

it('never sends audio that cannot be attributed to an account', async () => {
  vi.useFakeTimers();
  const captureGrant = grant();
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        captureGrant,
        consentReady: true,
      }),
    { wrapper }
  );

  await act(() => hook.result.current.start());
  await act(async () => {
    mocks.onChunk?.(new Blob(['audio']), 0, { kind: 'microphone' });
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).not.toHaveBeenCalled();
  hook.unmount();
});

it('discards buffered audio and disconnects taps as soon as the room invalidates the grant', async () => {
  vi.useFakeTimers();
  const captureGrant = grant();
  const unapprovedSource = { ...source, participantId: 'unapproved' };
  const hook = renderHook(
    () =>
      useMeetingAi(
        'workspace',
        'meeting',
        [source, unapprovedSource],
        true,
        true,
        'actor-a',
        {
          captureGrant,
          consentReady: true,
        }
      ),
    { wrapper }
  );
  await act(() => hook.result.current.start());
  expect(mocks.updateTaps).toHaveBeenLastCalledWith(
    [source],
    expect.any(Number)
  );
  await act(async () => {
    mocks.onChunk?.(new Blob(['buffered']), 0);
    invalidateRoomCapture('meeting');
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.discardSources).toHaveBeenCalledOnce();
  expect(mocks.upload).not.toHaveBeenCalled();
  hook.unmount();
});

it('refuses to attach taps using a grant for another recording session', async () => {
  const captureGrant = { ...grant(), sessionId: 'ended-session' };
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        captureGrant,
        consentReady: true,
      }),
    { wrapper }
  );
  await act(() => hook.result.current.start());
  expect(mocks.updateTaps).not.toHaveBeenCalled();
  hook.unmount();
});

it('drops old buffers when a higher grant revision arrives before invalidation', async () => {
  vi.useFakeTimers();
  let captureGrant = grant();
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        consentReady: true,
        captureGrant,
      }),
    { wrapper }
  );
  await act(() => hook.result.current.start());
  act(() => mocks.onChunk?.(new Blob(['old audio']), 0));
  captureGrant = { ...grant(), revision: 2 };
  hook.rerender();
  expect(mocks.discardSources).toHaveBeenCalledOnce();

  act(() => invalidateRoomCapture('meeting', 2));
  expect(mocks.discardSources).toHaveBeenCalledOnce();
  await act(async () => {
    mocks.onChunk?.(new Blob(['new']), 1);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).toHaveBeenCalledOnce();
  const form = mocks.upload.mock.calls[0]?.[2] as FormData;
  expect(form.get('captureRevision')).toBe('2');
  expect((form.get('audio_0') as File).size).toBe(3);
  expect(form.has('audio_1')).toBe(false);
  hook.unmount();
});

it('keeps recovery cleared when consent is withdrawn during an in-flight upload', async () => {
  vi.useFakeTimers();
  const captureGrant = grant();
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        captureGrant,
        consentReady: true,
      }),
    { wrapper }
  );
  await act(() => hook.result.current.start());
  mocks.upload.mockReturnValueOnce(new Promise(() => {}));
  await act(async () => {
    mocks.onChunk?.(new Blob(['in flight']), 0);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.upload).toHaveBeenCalledOnce();
  await act(async () => {
    invalidateRoomCapture('meeting');
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(hook.result.current.recovering).toBe(false);
  expect(hook.result.current.pendingChunks).toBe(0);
  hook.unmount();
});

it('requests Stop without flushing and sends zero chunks for speech after the click', async () => {
  vi.useFakeTimers();
  const hook = renderHook(
    () =>
      useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
        captureGrant: grant(),
        consentReady: true,
      }),
    { wrapper }
  );
  await act(() => hook.result.current.start());
  mocks.update.mockRejectedValueOnce(
    Object.assign(new Error('Unavailable'), { status: 503 })
  );
  await act(async () => {
    mocks.onChunk?.(new Blob(['buffered']), 0);
    const stopping = hook.result.current.finish().catch((error) => error);
    mocks.onChunk?.(new Blob(['speech after click']), 1);
    expect((await stopping).status).toBe(503);
    await vi.advanceTimersByTimeAsync(10_100);
  });
  expect(mocks.stop).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenLastCalledWith(
    'workspace',
    'meeting',
    expect.objectContaining({ action: 'finish' })
  );
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(hook.result.current.capturing).toBe(false);
  hook.unmount();
});

it.each([409, 503])(
  'halts capture and retries on a %s not-active response',
  async (status) => {
    vi.useFakeTimers();
    const captureGrant = grant();
    const hook = renderHook(
      () =>
        useMeetingAi('workspace', 'meeting', [source], true, true, 'actor-a', {
          captureGrant,
          consentReady: true,
        }),
      { wrapper }
    );
    await act(() => hook.result.current.start());
    mocks.upload.mockRejectedValueOnce(
      Object.assign(new Error('Transcript session is not active'), { status })
    );
    await act(async () => {
      mocks.onChunk?.(new Blob(['first']), 0);
      await vi.advanceTimersByTimeAsync(10_100);
      mocks.onChunk?.(new Blob(['late']), 10);
      await vi.advanceTimersByTimeAsync(10_100);
    });
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(hook.result.current.capturing).toBe(false);
    hook.unmount();
  }
);
