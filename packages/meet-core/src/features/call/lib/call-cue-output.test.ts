import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carriesActivation, createCueOutput } from './call-cue-output';

class FakeContext {
  state = 'suspended';
  resumes = 0;
  closed = 0;
  /** What the next resume does; by default the context starts. */
  onResume: () => Promise<void> = () => {
    this.state = 'running';
    return Promise.resolve();
  };
  resume = () => {
    this.resumes += 1;
    return this.onResume();
  };
  close = () => {
    this.closed += 1;
    this.state = 'closed';
    return Promise.resolve();
  };
}

const never = () => new Promise<void>(() => {});
const rejects = () => Promise.reject(new Error('InvalidStateError'));

let made: FakeContext[] = [];
let plan: Array<(context: FakeContext) => void> = [];
let failConstruction = false;
const setup = () =>
  createCueOutput(() => {
    if (failConstruction) throw new Error('unavailable');
    const context = new FakeContext();
    plan.shift()?.(context);
    made.push(context);
    return context as unknown as AudioContext;
  });
const settled = () => vi.advanceTimersByTimeAsync(0);
async function gesture(output: ReturnType<typeof setup>) {
  output.unlock();
  await settled();
}

beforeEach(() => {
  made = [];
  plan = [];
  failConstruction = false;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createCueOutput', () => {
  it('creates one context on the first gesture and reuses it', async () => {
    const output = setup();
    expect(made).toHaveLength(0);
    expect(output.playable()).toBeNull();
    await gesture(output);
    await gesture(output);
    expect(made).toHaveLength(1);
    expect(made[0]!.resumes).toBe(1);
    expect(output.playable()).toBe(made[0]);
  });

  it('keeps one resume in flight however many gestures arrive', async () => {
    plan = [(context) => (context.onResume = never)];
    const output = setup();
    for (let i = 0; i < 100; i++) await gesture(output);
    expect(made).toHaveLength(1);
    expect(made[0]!.resumes).toBe(1);
  });

  it('resumes the same context when it is suspended again', async () => {
    const output = setup();
    await gesture(output);
    made[0]!.state = 'suspended';
    expect(output.playable()).toBeNull();
    await gesture(output);
    expect(made).toHaveLength(1);
    expect(made[0]!.resumes).toBe(2);
  });

  it.each([
    ['rejects', rejects],
    [
      'throws',
      () => {
        throw new Error('NotSupportedError');
      },
    ],
    ['resolves without starting', () => Promise.resolve()],
  ])(
    'replaces a context on the next gesture when resume %s',
    async (_, onResume) => {
      plan = [(context) => (context.onResume = onResume)];
      const output = setup();
      await gesture(output);
      expect(made).toHaveLength(1);
      await gesture(output);
      expect(made).toHaveLength(2);
      expect(made[0]!.closed).toBe(1);
      expect(output.playable()).toBe(made[1]);
    }
  );

  it('replaces a closed context on the next gesture', async () => {
    const output = setup();
    await gesture(output);
    made[0]!.state = 'closed';
    expect(output.playable()).toBeNull();
    await gesture(output);
    expect(output.playable()).toBe(made[1]);
  });

  it('replaces a context whose resume is still pending 2 seconds on', async () => {
    plan = [(context) => (context.onResume = never)];
    const output = setup();
    await gesture(output);
    await vi.advanceTimersByTimeAsync(1999);
    await gesture(output);
    expect(made).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await gesture(output);
    expect(made[0]!.closed).toBe(1);
    expect(output.playable()).toBe(made[1]);
  });

  it('ignores a late result from a replaced context', async () => {
    let fail = () => {};
    plan = [
      (context) =>
        (context.onResume = () =>
          new Promise<void>((_, reject) => {
            fail = () => reject(new Error('AbortError'));
          })),
    ];
    const output = setup();
    await gesture(output);
    await vi.advanceTimersByTimeAsync(2000);
    await gesture(output);
    fail();
    await settled();
    made[1]!.state = 'suspended';
    await gesture(output);
    expect(made).toHaveLength(2);
    expect(made[1]!.resumes).toBe(2);
  });

  it('retries a failed construction on the next gesture', async () => {
    const output = setup();
    failConstruction = true;
    await gesture(output);
    expect(output.playable()).toBeNull();
    failConstruction = false;
    await gesture(output);
    expect(output.playable()).toBe(made[0]);
  });

  it('does not resume a context that starts running', async () => {
    plan = [(context) => (context.state = 'running')];
    const output = setup();
    await gesture(output);
    expect(made[0]!.resumes).toBe(0);
  });

  it('closes on disposal and builds afresh on a later gesture', async () => {
    const output = setup();
    await gesture(output);
    output.dispose();
    expect(made[0]!.closed).toBe(1);
    expect(output.playable()).toBeNull();
    await gesture(output);
    expect(output.playable()).toBe(made[1]);
  });
});

describe('carriesActivation', () => {
  it.each([
    ['pointerdown', {}, true],
    ['pointerdown', { pointerType: 'mouse' }, true],
    ['pointerdown', { pointerType: 'touch' }, false],
    ['pointerdown', { pointerType: 'pen' }, false],
    ['pointerup', { pointerType: 'touch' }, true],
    ['keydown', { key: 'a' }, true],
    ['keydown', { key: 'Escape' }, false],
  ])('%s %o is %s', (type, extra, expected) => {
    expect(carriesActivation(Object.assign(new Event(type), extra))).toBe(
      expected
    );
  });
});
