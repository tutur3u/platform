import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUE_OUTPUT_TIMEOUT_MS, createCueOutput } from './call-cue-output';

type Step = 'ok' | 'reject' | 'throw' | 'hang';

/**
 * A context whose switches and resumes follow a script. Like WebKit, it
 * suspends while switching and stays suspended until it is resumed.
 */
class FakeContext {
  state = 'suspended';
  /** The speaker audio currently leaves through. */
  sink = '';
  closed = 0;
  resumes = 0;
  requests: string[] = [];
  onSink: (sinkId: string) => Step | Promise<void> = () => 'ok';
  onResume: () => Step | Promise<void> = () => 'ok';

  private run(step: Step | Promise<void>, done: () => void) {
    if (step === 'throw') throw new Error('NotSupportedError');
    if (step === 'reject') return Promise.reject(new Error('AbortError'));
    if (step === 'hang') return new Promise<void>(() => {});
    return step === 'ok' ? Promise.resolve(done()) : step.then(done);
  }
  setSinkId = (sinkId: string) => {
    this.requests.push(sinkId);
    this.state = 'suspended';
    return this.run(this.onSink(sinkId), () => {
      this.sink = sinkId;
    });
  };
  resume = () => {
    this.resumes += 1;
    return this.run(this.onResume(), () => {
      this.state = 'running';
    });
  };
  close = () => {
    this.closed += 1;
    this.state = 'closed';
    return Promise.resolve();
  };
}

function deferred() {
  let resolve = () => {};
  let reject = () => {};
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = () => no(new Error('AbortError'));
  });
  return { promise, resolve, reject };
}

let made: FakeContext[] = [];
let failConstruction = false;
const setup = () =>
  createCueOutput(() => {
    if (failConstruction) throw new Error('unavailable');
    const context = new FakeContext();
    made.push(context);
    return context as unknown as AudioContext;
  });
const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function unlocked() {
  const output = setup();
  output.unlock();
  await flush();
  return { output, context: made[0]! };
}

beforeEach(() => {
  made = [];
  failConstruction = false;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createCueOutput', () => {
  it('is not playable until a switch has settled, even while running', async () => {
    const { output, context } = await unlocked();
    const sink = deferred();
    context.onSink = () => sink.promise;
    output.select('headset');
    context.state = 'running';
    expect(output.playable()).toBeNull();
    sink.resolve();
    await flush();
    expect(output.playable()).toBe(context);
    expect(context.sink).toBe('headset');
  });

  it('resumes a suspended context that cannot select speakers', async () => {
    const { output, context } = await unlocked();
    Reflect.deleteProperty(context, 'setSinkId');
    context.state = 'suspended';
    output.select('desk');
    await flush();
    expect(output.playable()).toBe(context);
    expect(made).toHaveLength(1);
  });

  it.each(['reject', 'throw'] as const)(
    'returns to the default speaker when a switch fails by %s',
    async (step) => {
      const { output, context } = await unlocked();
      context.onSink = (id) => (id ? step : 'ok');
      output.select('gone');
      await flush();
      expect(context.requests).toEqual(['gone', '']);
      expect(output.playable()).toBe(context);
      expect(made).toHaveLength(1);
    }
  );

  it('treats a stalled switch as failed after the time limit', async () => {
    const { output, context } = await unlocked();
    context.onSink = (id) => (id ? 'hang' : 'ok');
    output.select('hung');
    await flush(CUE_OUTPUT_TIMEOUT_MS - 1);
    expect(context.requests).toEqual(['hung']);
    expect(output.playable()).toBeNull();
    await flush(1);
    expect(context.requests).toEqual(['hung', '']);
    expect(output.playable()).toBe(context);
  });

  it('replaces the context when the default switch stalls too', async () => {
    const { output, context } = await unlocked();
    context.onSink = () => 'hang';
    output.select('hung');
    await flush(CUE_OUTPUT_TIMEOUT_MS * 2);
    expect(context.closed).toBe(1);
    expect(output.playable()).toBe(made[1]);
  });

  it('replaces the context when it cannot resume in time', async () => {
    const { output, context } = await unlocked();
    context.onResume = () => 'hang';
    output.select('headset');
    await flush(CUE_OUTPUT_TIMEOUT_MS * 2);
    expect(context.requests).toEqual(['headset', '']);
    expect(context.closed).toBe(1);
    expect(output.playable()).toBe(made[1]);
  });

  it('never stays on the previous speaker when the default switch fails', async () => {
    const { output, context } = await unlocked();
    output.select('desk');
    await flush();
    context.onSink = () => 'reject';
    output.select('gone');
    await flush();
    expect(context.closed).toBe(1);
    expect(made[1]!.sink).toBe('');
    expect(output.playable()).toBe(made[1]);
  });

  it('replaces the context when returning to the default speaker fails', async () => {
    const { output, context } = await unlocked();
    output.select('desk');
    await flush();
    context.onSink = () => 'reject';
    output.select('');
    await flush();
    expect(context.requests).toEqual(['desk', '']);
    expect(output.playable()).toBe(made[1]);
  });

  it('builds a new context on the next gesture after a failed construction', async () => {
    const { output, context } = await unlocked();
    context.onSink = () => 'reject';
    failConstruction = true;
    output.select('gone');
    await flush();
    expect(context.closed).toBe(1);
    expect(output.playable()).toBeNull();
    output.select('');
    failConstruction = false;
    output.unlock();
    await flush();
    expect(made).toHaveLength(2);
    expect(output.playable()).toBe(made[1]);
  });

  it('ignores a late failure of a superseded switch', async () => {
    const { output, context } = await unlocked();
    const slow = deferred();
    context.onSink = (id) => (id === 'slow' ? slow.promise : 'ok');
    output.select('slow');
    output.select('headset');
    slow.reject();
    await flush();
    expect(context.requests).toEqual(['slow', 'headset']);
    expect(output.playable()).toBe(context);
  });

  it('does not resume for a superseded switch that succeeds late', async () => {
    const { output, context } = await unlocked();
    const slow = deferred();
    context.onSink = (id) => (id === 'slow' ? slow.promise : 'hang');
    output.select('slow');
    output.select('headset');
    const resumes = context.resumes;
    slow.resolve();
    await flush();
    expect(context.resumes).toBe(resumes);
    expect(output.playable()).toBeNull();
  });

  it.each(['default switch', 'resume'] as const)(
    'keeps the newer speaker when an older recovery fails at its %s',
    async (stage) => {
      const { output, context } = await unlocked();
      const older = deferred();
      context.onSink = (id) => {
        if (id === 'gone') return 'reject';
        return !id && stage === 'default switch' ? older.promise : 'ok';
      };
      if (stage === 'resume') context.onResume = () => older.promise;
      output.select('gone');
      await flush();
      context.onResume = () => 'ok';
      output.select('headset');
      await flush();
      older.reject();
      await flush(CUE_OUTPUT_TIMEOUT_MS * 2);
      expect(context.closed).toBe(0);
      expect(made).toHaveLength(1);
      expect(context.sink).toBe('headset');
      expect(output.playable()).toBe(context);
    }
  );

  it.each(['resolve', 'reject'] as const)(
    'starts no work after disposal when a pending switch can %s',
    async (outcome) => {
      const { output, context } = await unlocked();
      const sink = deferred();
      context.onSink = () => sink.promise;
      output.select('headset');
      const resumes = context.resumes;
      output.dispose();
      sink[outcome]();
      await flush(CUE_OUTPUT_TIMEOUT_MS * 2);
      expect(context.requests).toEqual(['headset']);
      expect(context.resumes).toBe(resumes);
      expect(context.closed).toBe(1);
      expect(made).toHaveLength(1);
      expect(output.playable()).toBeNull();
    }
  );

  it('routes the selected speaker again after disposal and a new gesture', async () => {
    const { output } = await unlocked();
    output.select('desk');
    await flush();
    output.dispose();
    output.unlock();
    await flush();
    expect(made[1]!.sink).toBe('desk');
    expect(output.playable()).toBe(made[1]);
  });

  it('replaces a context the browser closed, abandoning its pending switch', async () => {
    const { output, context } = await unlocked();
    const sink = deferred();
    context.onSink = () => sink.promise;
    output.select('headset');
    output.select('');
    context.state = 'closed';
    output.unlock();
    await flush();
    // The gesture alone replaces it, while the old switch is still pending.
    expect(output.playable()).toBe(made[1]);
    sink.reject();
    await flush(CUE_OUTPUT_TIMEOUT_MS * 2);
    expect(made).toHaveLength(2);
    expect(output.playable()).toBe(made[1]);
  });
});
