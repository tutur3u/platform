import { describe, expect, it, vi } from 'vitest';
import { recoverMeetChunk } from './chunk-recovery';

describe('transcription recovery', () => {
  it('keeps polling an in-flight attempt after a lost response', async () => {
    const upload = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('network unavailable'))
      .mockResolvedValueOnce({ status: 'processing' })
      .mockResolvedValueOnce({ status: 'completed', transcript: 'Recovered' });
    const onRetry = vi.fn();
    const result = await recoverMeetChunk(upload, {
      deadline: 10_000,
      now: () => 0,
      wait: async () => {},
      onRetry,
    });
    expect(result).toEqual({ status: 'completed', transcript: 'Recovered' });
    expect(upload).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
  it('does not retry denied or ended sessions', async () => {
    const upload = vi.fn().mockRejectedValue({ status: 403 });
    await expect(
      recoverMeetChunk(upload, {
        deadline: 10_000,
        now: () => 0,
        onRetry: vi.fn(),
      })
    ).rejects.toEqual({ status: 403 });
    expect(upload).toHaveBeenCalledTimes(1);
  });
  it('bounds recovery time without treating missing content as completed', async () => {
    let now = 0;
    const upload = vi.fn().mockResolvedValue({ status: 'failed' });
    await expect(
      recoverMeetChunk(upload, {
        deadline: 3000,
        now: () => now,
        wait: async (ms) => {
          now += ms;
        },
        onRetry: vi.fn(),
      })
    ).rejects.toThrow('recovery timed out');
    expect(now).toBe(3000);
  });
});

it('never starts an upload after the queued deadline expires', async () => {
  const upload = vi.fn();
  await expect(
    recoverMeetChunk(upload, {
      deadline: 100,
      now: () => 100,
      onRetry: vi.fn(),
    })
  ).rejects.toThrow('recovery timed out');
  expect(upload).not.toHaveBeenCalled();
});
it('lets one attempt outlast the provider budget before it is abandoned', async () => {
  vi.useFakeTimers();
  try {
    let aborted = false;
    const upload = vi.fn(
      (signal: AbortSignal) =>
        new Promise<{ status: string }>((resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
          setTimeout(() => resolve({ status: 'completed' }), 60_000);
        })
    );
    const task = recoverMeetChunk(upload, {
      deadline: Date.now() + 5 * 60_000,
      onRetry: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(task).resolves.toEqual({ status: 'completed' });
    expect(aborted).toBe(false);
    expect(upload).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('aborts a stalled upload and releases the recovery queue', async () => {
  vi.useFakeTimers();
  try {
    const upload = vi.fn(
      (signal: AbortSignal) =>
        new Promise<{ status: string }>((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('aborted')))
        )
    );
    const task = recoverMeetChunk(upload, {
      deadline: Date.now() + 1000,
      onRetry: vi.fn(),
    });
    const assertion = expect(task).rejects.toThrow('recovery timed out');
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(upload).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('cancels a backoff immediately when the meeting is left', async () => {
  const controller = new AbortController();
  const upload = vi.fn().mockResolvedValue({ status: 'processing' });
  const task = recoverMeetChunk(upload, {
    deadline: Date.now() + 10000,
    signal: controller.signal,
    onRetry: () => controller.abort(new Error('left')),
    wait: () => new Promise(() => {}),
  });
  await expect(task).rejects.toThrow('left');
  expect(upload).toHaveBeenCalledTimes(1);
});

it('does not advertise reconnecting when credits require user action', async () => {
  const error = { status: 402, message: 'Synthetic credit admission' };
  const upload = vi.fn().mockRejectedValue(error);
  const onRetry = vi.fn();
  await expect(
    recoverMeetChunk(upload, {
      deadline: 10000,
      now: () => 0,
      onRetry,
      wait: async () => {
        throw new Error('Unexpected retry after credit denial');
      },
    })
  ).rejects.toBe(error);
  expect(upload).toHaveBeenCalledTimes(1);
  expect(onRetry).not.toHaveBeenCalled();
});

it('does not retry a model-policy refusal even when the service returns 503', async () => {
  const error = { status: 503, code: 'MEET_AI_MODEL_UNAVAILABLE' };
  const upload = vi.fn().mockRejectedValue(error);
  const onRetry = vi.fn();

  await expect(
    recoverMeetChunk(upload, { deadline: Date.now() + 1000, onRetry })
  ).rejects.toEqual(error);
  expect(upload).toHaveBeenCalledTimes(1);
  expect(onRetry).not.toHaveBeenCalled();
});

it('releases a stalled request that ignores its abort signal', async () => {
  vi.useFakeTimers();
  try {
    const upload = vi.fn(() => new Promise<{ status: string }>(() => {}));
    const task = recoverMeetChunk(upload, {
      deadline: Date.now() + 1000,
      onRetry: vi.fn(),
    });
    const settled = vi.fn();
    void task.catch(settled);
    await vi.advanceTimersByTimeAsync(1000);
    expect(settled).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Transcription recovery timed out' })
    );
  } finally {
    vi.useRealTimers();
  }
});

it('tries a fresh authenticated request once after a 401', async () => {
  const upload = vi
    .fn()
    .mockRejectedValueOnce({ status: 401 })
    .mockResolvedValueOnce({ status: 'completed' });
  await expect(
    recoverMeetChunk(upload, {
      deadline: Date.now() + 1000,
      onRetry: vi.fn(),
      wait: async () => {},
    })
  ).resolves.toEqual({ status: 'completed' });
  expect(upload).toHaveBeenCalledTimes(2);
});

it('honors server backoff without outliving the buffered chunk', async () => {
  let now = 0;
  const upload = vi.fn().mockRejectedValue({ status: 429, retryAfter: 60 });
  const wait = vi.fn(async (ms: number) => {
    now += ms;
  });
  await expect(
    recoverMeetChunk(upload, {
      deadline: 5000,
      now: () => now,
      wait,
      onRetry: vi.fn(),
    })
  ).rejects.toThrow('recovery timed out');
  expect(wait).toHaveBeenCalledWith(5000);
  expect(upload).toHaveBeenCalledOnce();
});

it('stops after the refreshed request returns a second 401', async () => {
  const denied = { status: 401 };
  const upload = vi.fn().mockRejectedValue(denied);
  await expect(
    recoverMeetChunk(upload, {
      deadline: 5000,
      now: () => (upload.mock.calls.length >= 3 ? 5000 : 0),
      wait: async () => {},
      onRetry: vi.fn(),
    })
  ).rejects.toBe(denied);
  expect(upload).toHaveBeenCalledTimes(2);
});

it('clears the scheduled backoff when capture is aborted', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const retrying = vi.fn();
    const task = recoverMeetChunk(async () => ({ status: 'processing' }), {
      deadline: Date.now() + 5000,
      signal: controller.signal,
      onRetry: retrying,
    });
    const rejected = expect(task).rejects.toThrow('capture stopped');
    await vi.advanceTimersByTimeAsync(0);
    expect(retrying).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(1);
    controller.abort(new Error('capture stopped'));
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('never starts backoff after an upload is invalidated by consent withdrawal', async () => {
  const controller = new AbortController();
  const error = new Error('consent withdrawn');
  const upload = vi.fn(() => new Promise<{ status: string }>(() => {}));
  const onRetry = vi.fn();
  const result = recoverMeetChunk(upload, {
    deadline: Date.now() + 5000,
    signal: controller.signal,
    onRetry,
  });
  expect(upload).toHaveBeenCalledOnce();
  controller.abort(error);
  await expect(result).rejects.toBe(error);
  expect(onRetry).not.toHaveBeenCalled();
});
