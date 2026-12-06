import { expect, it, vi } from 'vitest';
import { RoomVoiceStatusQueue } from './status-queue';

it('skips queued writes after invalidate advances the generation', async () => {
  const queue = new RoomVoiceStatusQueue();
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  let releaseFirst!: () => void;
  const first = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const writeFirst = vi.fn(() => {
    markStarted();
    return first;
  });
  const writeSecond = vi.fn(async () => undefined);
  const abort = vi.fn();

  const p1 = queue.report(
    () => true,
    () => true,
    writeFirst,
    abort
  );
  const p2 = queue.report(
    () => true,
    () => true,
    writeSecond,
    abort
  );
  await started;
  queue.invalidate();
  releaseFirst();
  await Promise.all([p1, p2]);

  expect(writeFirst).toHaveBeenCalledOnce();
  expect(writeSecond).not.toHaveBeenCalled();
  expect(abort).not.toHaveBeenCalled();
});

it('suppresses abort for invalidated failures but aborts current ones', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const queue = new RoomVoiceStatusQueue();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let rejectFirst!: (error: Error) => void;
    const first = new Promise<void>((_resolve, reject) => {
      rejectFirst = reject;
    });
    const abort = vi.fn();

    const stale = queue.report(
      () => true,
      () => true,
      () => {
        markStarted();
        return first;
      },
      abort
    );
    await started;
    queue.invalidate();
    rejectFirst(new Error('stale failure'));
    await stale;
    expect(abort).not.toHaveBeenCalled();

    await queue.report(
      () => true,
      () => true,
      async () => {
        throw new Error('current failure');
      },
      abort
    );
    expect(abort).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
  }
});

it('skips writes when current or sameTicket is false and ignores foreign rejections', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const queue = new RoomVoiceStatusQueue();
    const write = vi.fn(async () => undefined);
    const abort = vi.fn();

    await queue.report(
      () => false,
      () => true,
      write,
      abort
    );
    await queue.report(
      () => true,
      () => false,
      write,
      abort
    );
    expect(write).not.toHaveBeenCalled();

    let same = true;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let rejectWrite!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => {
      rejectWrite = reject;
    });
    const foreign = queue.report(
      () => true,
      () => same,
      () => {
        markStarted();
        return pending;
      },
      abort
    );
    await started;
    same = false;
    rejectWrite(new Error('foreign ticket'));
    await foreign;
    expect(abort).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});
