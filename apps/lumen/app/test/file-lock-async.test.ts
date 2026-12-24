import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { withFileLock, withFileLockAsync } from '../src/secrets/file-lock';
import { temporaryHome } from './helpers';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

let temporary: ReturnType<typeof temporaryHome>;
let lock = '';

beforeEach(() => {
  temporary = temporaryHome();
  lock = join(temporary.home, 'secrets.json.lock');
});
afterEach(() => temporary.cleanup());

const plant = (pid: number, nonce = 'planted') =>
  writeFileSync(lock, JSON.stringify({ pid, at: Date.now(), nonce }), { mode: 0o600 });

async function codeOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'no error';
}

/** Another process that tries to take the lock and reports what happened. */
async function otherProcess(waitMs: number) {
  const child = Bun.spawn(
    [process.execPath, 'test/fixtures/lock-taker.ts', temporary.home, join(temporary.home, `ready-${waitMs}`), join(temporary.home, `done-${waitMs}`), '10', String(waitMs)],
    { stdout: 'pipe', stderr: 'pipe', cwd: join(import.meta.dir, '..') }
  );
  const output = (await new Response(child.stdout).text()).trim();
  await child.exited;
  return output;
}

/** A clock that only moves when the code pauses without blocking, and that stops a runaway loop. */
function fakeClock() {
  let time = 9_000_000;
  let reads = 0;
  const start = time;
  return {
    elapsed: () => time - start,
    monotonic: () => {
      if (++reads > 5000) throw new Error('still waiting although the clock never moved: the wait blocked');
      return time;
    },
    sleepAsync: async (ms: number) => {
      time += ms;
      await Promise.resolve();
    },
  };
}

describe('the asynchronous key file lock', () => {
  test('takes the lock before it first awaits', async () => {
    const running = withFileLockAsync(lock, async () => 'done');
    expect(existsSync(lock)).toBe(true);
    expect(await running).toBe('done');
    expect(existsSync(lock)).toBe(false);
  });

  test('keeps another process out while an awaited run is in progress, and lets it in afterwards', async () => {
    let during = '';
    await withFileLockAsync(lock, async () => {
      await Bun.sleep(30);
      // A second process tries while this run is still waiting on something slow.
      during = await otherProcess(150);
      await Bun.sleep(30);
      expect(existsSync(lock)).toBe(true);
    });
    expect(during).toBe('key_file_busy');
    expect(await otherProcess(1000)).toBe('entered');
  }, 20_000);

  test('two callers in this process run one after the other, without polling the file', async () => {
    const events: string[] = [];
    const polls: number[] = [];
    const options = {
      sleepAsync: (ms: number) => {
        if (ms < 100) polls.push(ms);
        return new Promise<void>((resolve) => setTimeout(resolve, ms));
      },
    };
    const first = withFileLockAsync(
      lock,
      async () => {
        events.push('first starts');
        await Bun.sleep(80);
        events.push('first ends');
      },
      options
    );
    const second = withFileLockAsync(
      lock,
      async () => {
        events.push('second starts');
        events.push('second ends');
      },
      options
    );
    await Promise.all([first, second]);
    expect(events).toEqual(['first starts', 'first ends', 'second starts', 'second ends']);
    // The second waited in line in this process; it did not retry the file every few milliseconds.
    expect(polls).toEqual([]);
    expect(existsSync(lock)).toBe(false);
  });

  test('callers in this process are served in the order they asked', async () => {
    const order: number[] = [];
    const runs = [0, 1, 2, 3, 4, 5].map((index) =>
      withFileLockAsync(lock, async () => {
        order.push(index);
        await Bun.sleep(5);
      })
    );
    await Promise.all(runs);
    expect(order).toEqual([0, 1, 2, 3, 4, 5]);
  });

  test('a run that rejects releases the lock and passes the error on', async () => {
    await expect(
      withFileLockAsync(lock, async () => {
        await Bun.sleep(5);
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    expect(existsSync(lock)).toBe(false);
    expect(await withFileLockAsync(lock, async () => 'next')).toBe('next');
  });

  test('a rejecting run does not stop the caller waiting behind it', async () => {
    const first = withFileLockAsync(lock, async () => {
      await Bun.sleep(20);
      throw new Error('boom');
    });
    const second = withFileLockAsync(lock, async () => 'second');
    await expect(first).rejects.toThrow('boom');
    expect(await second).toBe('second');
  });

  test('a run that never settles makes the next caller in this process fail closed within the bound', async () => {
    void withFileLockAsync(lock, () => new Promise<never>(() => {}));
    const clock = fakeClock();
    let ran = false;
    const code = await codeOf(
      withFileLockAsync(
        lock,
        async () => {
          ran = true;
        },
        { waitMs: 500, monotonic: clock.monotonic, sleepAsync: clock.sleepAsync }
      )
    );
    expect(code).toBe('key_file_busy');
    expect(ran).toBe(false);
    expect(clock.elapsed()).toBeLessThanOrEqual(500);
    expect(existsSync(lock)).toBe(true);
  });

  test('a lock held by another process ends in key_file_busy within the bound, without blocking the loop', async () => {
    plant(process.pid, 'other-process');
    const clock = fakeClock();
    let ran = false;
    const code = await codeOf(
      withFileLockAsync(
        lock,
        async () => {
          ran = true;
        },
        { waitMs: 500, monotonic: clock.monotonic, sleepAsync: clock.sleepAsync }
      )
    );
    expect(code).toBe('key_file_busy');
    expect(ran).toBe(false);
    expect(clock.elapsed()).toBeLessThan(500 + 40);
    expect(JSON.parse(readFileSync(lock, 'utf8')).nonce).toBe('other-process');
  });

  test('waits with a timer, so something else in this process can let the lock go meanwhile', async () => {
    plant(process.pid, 'about-to-leave');
    setTimeout(() => rmSync(lock), 100);
    expect(await withFileLockAsync(lock, async () => 'in', { waitMs: 3000 })).toBe('in');
  }, 10_000);

  test('the synchronous and asynchronous locks are never both held: a synchronous caller fails closed at once', async () => {
    let inside = false;
    let syncRan = false;
    let syncCode = 'no error';
    let waited = Infinity;
    await withFileLockAsync(lock, async () => {
      await Bun.sleep(20);
      const started = performance.now();
      try {
        withFileLock(
          lock,
          () => {
            syncRan = true;
          },
          { waitMs: 5000 }
        );
      } catch (error) {
        syncCode = (error as { code?: string }).code ?? 'no code';
      }
      waited = performance.now() - started;
      inside = existsSync(lock);
    });
    expect(syncCode).toBe('key_file_busy');
    expect(syncRan).toBe(false);
    expect(inside).toBe(true);
    // It did not sit out the wait: waiting would only have blocked the run it was waiting for.
    expect(waited).toBeLessThan(1000);
  }, 20_000);
});

describe('waiting is the only pending work', () => {
  const entry = join(import.meta.dir, 'fixtures', 'wait-async-lock.ts');

  async function runChild(command: string[]) {
    plant(process.pid, 'held-by-parent');
    const child = Bun.spawn(command, { stdout: 'pipe', stderr: 'pipe', cwd: join(import.meta.dir, '..') });
    const stop = setTimeout(() => child.kill(), 15_000);
    const code = await child.exited;
    clearTimeout(stop);
    const output = (await new Response(child.stdout).text()).trim();
    return { code, output };
  }

  const leftovers = () => readdirSync(temporary.home).filter((name) => name.endsWith('.tmp'));

  test('under Bun, a process whose contended wait is its only work ends in key_file_busy by its own handler', async () => {
    const { code, output } = await runChild([process.execPath, entry, lock, '300']);
    expect({ code, output }).toEqual({ code: 42, output: 'key_file_busy' });
    // Only the holder's lock is there, untouched, and nothing was left by the waiter.
    expect(JSON.parse(readFileSync(lock, 'utf8')).nonce).toBe('held-by-parent');
    expect(leftovers()).toEqual([]);
  }, 30_000);

  // Node ends a process with exit code 13 when an awaited promise is still unsettled and nothing
  // else is pending, which is what an unreferenced wait timer would cause. The same code is
  // bundled for Node, so the check does not depend on the runtime this suite runs on.
  const node = Bun.which('node');
  test.skipIf(!node)('under Node, the same wait ends by the same handler and never with exit code 13', async () => {
    const built = await Bun.build({
      entrypoints: [entry],
      target: 'node',
      format: 'esm',
      outdir: join(temporary.home, 'bundle'),
      naming: '[name].mjs',
    });
    expect(built.success).toBe(true);
    const { code, output } = await runChild([node as string, join(temporary.home, 'bundle', 'wait-async-lock.mjs'), lock, '300']);
    expect({ code, output }).toEqual({ code: 42, output: 'key_file_busy' });
    expect(JSON.parse(readFileSync(lock, 'utf8')).nonce).toBe('held-by-parent');
    expect(leftovers()).toEqual([]);
  }, 30_000);
});

describe('one lock under several spellings of its path', () => {
  const spellings = (home: string, lock: string) => {
    mkdirSync(join(home, 'sub'));
    symlinkSync(home, join(home, 'linked-home'));
    return {
      relative: relative(process.cwd(), lock),
      'dot parts': `${home}/./sub/../secrets.json.lock`,
      'through a linked folder': join(home, 'linked-home', 'secrets.json.lock'),
    };
  };

  test('a synchronous caller using another spelling fails closed at once while an awaited change holds it', async () => {
    const others = spellings(temporary.home, lock);
    for (const [name, other] of Object.entries(others)) {
      let ran = false;
      let code = 'no error';
      let waited = Infinity;
      await withFileLockAsync(lock, async () => {
        await Bun.sleep(10);
        const started = performance.now();
        try {
          withFileLock(other, () => void (ran = true), { waitMs: 1500 });
        } catch (error) {
          code = (error as { code?: string }).code ?? 'no code';
        }
        waited = performance.now() - started;
      });
      expect({ name, code, ran, quick: waited < 500 }).toEqual({ name, code: 'key_file_busy', ran: false, quick: true });
    }
  }, 30_000);

  test('an asynchronous caller using another spelling waits in line, not by polling the file', async () => {
    const others = spellings(temporary.home, lock);
    for (const [name, other] of Object.entries(others)) {
      const events: string[] = [];
      const polls: number[] = [];
      const options = {
        sleepAsync: (ms: number) => {
          if (ms < 100) polls.push(ms);
          return new Promise<void>((done) => setTimeout(done, ms));
        },
      };
      const first = withFileLockAsync(
        lock,
        async () => {
          events.push('first starts');
          await Bun.sleep(60);
          events.push('first ends');
        },
        options
      );
      const second = withFileLockAsync(
        other,
        async () => {
          events.push('second starts');
        },
        options
      );
      await Promise.all([first, second]);
      expect({ name, events, polls }).toEqual({ name, events: ['first starts', 'first ends', 'second starts'], polls: [] });
    }
  }, 30_000);
});

describe('the wait deadline', () => {
  test('a holder that lets go during the last pause does not let a late waiter in', async () => {
    plant(process.pid, 'releasing-late');
    const clock = fakeClock();
    let ran = false;
    const code = await codeOf(
      withFileLockAsync(
        lock,
        async () => {
          ran = true;
        },
        {
          waitMs: 500,
          monotonic: clock.monotonic,
          // The pause ends after the deadline, and the holder lets go during it.
          sleepAsync: async () => {
            await clock.sleepAsync(1000);
            rmSync(lock);
          },
        }
      )
    );
    expect(code).toBe('key_file_busy');
    expect(ran).toBe(false);
  });

  test('a lock taken after the deadline passed during its creation is released and not used', async () => {
    plant(process.pid, 'about-to-go');
    // Reads: 1 sets the deadline, 2 is the check before the second attempt, 3 is after taking the lock.
    const reads = [0, 100, 600];
    let read = 0;
    let ran = false;
    const code = await codeOf(
      withFileLockAsync(
        lock,
        async () => {
          ran = true;
        },
        {
          waitMs: 500,
          monotonic: () => reads[Math.min(read++, reads.length - 1)] as number,
          sleepAsync: async () => rmSync(lock),
        }
      )
    );
    expect(code).toBe('key_file_busy');
    expect(ran).toBe(false);
    expect(existsSync(lock)).toBe(false);
  });

  test('a queued caller whose deadline passes while it takes the lock does not run', async () => {
    // Reads for the second caller: 1 sets the deadline, 2 and 3 are the checks after the queue,
    // 4 is after taking the lock.
    const second = [0, 10, 10, 600];
    let read = 0;
    let secondRan = false;
    const first = withFileLockAsync(lock, async () => {
      await Bun.sleep(20);
    });
    const queued = withFileLockAsync(
      lock,
      async () => {
        secondRan = true;
      },
      { waitMs: 500, monotonic: () => second[Math.min(read++, second.length - 1)] as number }
    );
    await first;
    expect(await codeOf(queued)).toBe('key_file_busy');
    expect(secondRan).toBe(false);
    expect(existsSync(lock)).toBe(false);
  });

  test('reaching the front of the line after the deadline is too late', async () => {
    const clock = fakeClock();
    let secondRan = false;
    const options = {
      waitMs: 500,
      monotonic: clock.monotonic,
      // The timers of the queue wait never fire, as when the loop is busy.
      sleepAsync: () => new Promise<void>(() => {}),
    };
    const first = withFileLockAsync(
      lock,
      async () => {
        await Bun.sleep(20);
        // The first change finishes after the second caller's deadline has passed.
        await clock.sleepAsync(1000);
      },
      options
    );
    const second = withFileLockAsync(
      lock,
      async () => {
        secondRan = true;
      },
      options
    );
    await first;
    expect(await codeOf(second)).toBe('key_file_busy');
    expect(secondRan).toBe(false);
    expect(existsSync(lock)).toBe(false);
  });
});
