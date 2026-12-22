import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withFileLock } from '../src/secrets/file-lock';
import { FileSecretStore } from '../src/secrets/file-store';
import { SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let file = '';
let lock = '';

beforeEach(() => {
  temporary = temporaryHome();
  keychain = memoryKeychain();
  file = join(temporary.home, 'secrets.json');
  lock = `${file}.lock`;
});
afterEach(() => temporary.cleanup());

const plant = (pid: number, at = Date.now(), nonce = 'planted') =>
  writeFileSync(lock, JSON.stringify({ pid, at, nonce }), { mode: 0o600 });
const holder = () => JSON.parse(readFileSync(lock, 'utf8')) as { pid: number; at: number; nonce: string };
const contents = () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
const debris = () => readdirSync(temporary.home).filter((name) => name.endsWith('.tmp'));

/** A process id that belonged to a process that has already exited. */
function deadPid() {
  const finished = Bun.spawnSync(['true']);
  return finished.pid;
}

/** A clock that only moves when the code sleeps, and that stops a runaway loop. */
function fakeClock(boundMs: number) {
  const start = 5_000_000;
  let time = start;
  let reads = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    elapsed: () => time - start,
    now: () => {
      if (++reads > 5000) throw new Error(`still running ${time - start} ms in, bound ${boundMs} ms`);
      return time;
    },
    sleep: (ms: number) => {
      sleeps.push(ms);
      time += ms;
    },
  };
}

function busyCode(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'no error';
}

async function rejectionCode(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'no error';
}

async function withKeyFile(values: Record<string, string>) {
  const store = new SecretStore(temporary.home, keychain);
  await store.useFile();
  new FileSecretStore(temporary.home).update(() => values);
  return store;
}

describe('the key file lock', () => {
  test('is a private file beside the key file, names its holder, and is gone afterwards', () => {
    const store = new FileSecretStore(temporary.home, {
      afterSnapshot: () => {
        expect(statSync(lock).mode & 0o777).toBe(0o600);
        const held = holder();
        expect(held.pid).toBe(process.pid);
        expect(Math.abs(held.at - Date.now())).toBeLessThan(5000);
      },
    });
    store.update(() => ({}));
    expect(() => statSync(lock)).toThrow();
    expect(debris()).toEqual([]);
  });

  test('is released when the change fails', () => {
    const store = new FileSecretStore(temporary.home);
    store.update(() => ({}));
    expect(() =>
      store.update(() => {
        throw new Error('boom');
      })
    ).toThrow('boom');
    expect(() => statSync(lock)).toThrow();
    expect(store.update(() => ({ openai: 'v' }))).toBe(true);
    expect(contents()).toEqual({ openai: 'v' });
  });

  test('is released when the write fails', () => {
    const store = new FileSecretStore(temporary.home, {
      afterSnapshot: () => {
        throw new Error('disk full');
      },
    });
    expect(() => store.update(() => ({}))).toThrow('disk full');
    expect(() => statSync(lock)).toThrow();
  });

  test('a held lock makes a writer fail closed with a fixed code and write nothing', async () => {
    const original = canaryKey();
    const store = await withKeyFile({ openai: original });
    const before = readFileSync(file, 'utf8');
    plant(process.pid);
    const impatient = new SecretStore(temporary.home, keychain, SECRETS, { waitMs: 60 });

    expect(await rejectionCode(impatient.set('google', canaryKey()))).toBe('key_file_busy');
    expect(await rejectionCode(impatient.delete('openai'))).toBe('key_file_busy');
    expect(await rejectionCode(impatient.useKeychain())).toBe('key_file_busy');
    expect(await rejectionCode(impatient.useFile())).toBe('key_file_busy');
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(keychain.entries.size).toBe(0);
    expect(holder().nonce).toBe('planted');
    expect(debris()).toEqual([]);
    // Reading what is saved does not need the lock.
    expect(await store.get('openai')).toBe(original);
    expect((await store.status()).keys.find((key) => key.name === 'openai')?.set).toBe(true);
  });

  test('a lock held by a live process is never taken over, however old', async () => {
    const original = canaryKey();
    await withKeyFile({ openai: original });
    plant(process.pid, Date.now() - 3_600_000, 'slow-but-alive');
    const impatient = new FileSecretStore(temporary.home, { waitMs: 60 });
    let error: { code?: string; detail?: string } = {};
    try {
      impatient.update(() => ({}));
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(error.code).toBe('key_file_busy');
    // Age only changes what is reported.
    expect(error.detail).toContain('3600 seconds');
    expect(holder().nonce).toBe('slow-but-alive');
    expect(contents()).toEqual({ openai: original });
  });

  test('a lock left by a process that died is not taken over: the waiter fails closed and says what it knows', async () => {
    // A crash while holding the lock leaves it behind. Nothing removes it automatically,
    // because no check of "is this lock dead" can be made atomic with removing it.
    const original = canaryKey();
    const store = await withKeyFile({ openai: original });
    const before = readFileSync(file, 'utf8');
    plant(deadPid(), Date.now(), 'crashed');
    const impatient = new FileSecretStore(temporary.home, { waitMs: 40 });
    let error: { code?: string; detail?: string } = {};
    try {
      impatient.update(() => ({}));
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(error.code).toBe('key_file_busy');
    expect(error.detail).toContain('no longer running');
    expect(error.detail).toContain(`remove ${lock}`);
    expect(error.detail).toContain('Check first that no Lumen process is running');
    expect(holder().nonce).toBe('crashed');
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(debris()).toEqual([]);
    expect(await store.get('openai')).toBe(original);
    // After the documented removal, writers go ahead.
    rmSync(lock);
    expect(impatient.update((current) => ({ ...current }))).toBe(true);
  });

  test('a lock that cannot be read is not taken over', () => {
    writeFileSync(lock, 'not a record', { mode: 0o600 });
    expect(busyCode(() => new FileSecretStore(temporary.home, { waitMs: 40 }).update(() => ({})))).toBe(
      'key_file_busy'
    );
    expect(readFileSync(lock, 'utf8')).toBe('not a record');
  });

  test('waits in short jittered steps up to a bound, then fails closed', () => {
    plant(process.pid);
    let clock = 1_000_000;
    const sleeps: number[] = [];
    const store = new FileSecretStore(temporary.home, {
      waitMs: 500,
      monotonic: () => clock,
      sleep: (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    let wrote = false;
    expect(
      busyCode(() =>
        store.update(() => {
          wrote = true;
          return {};
        })
      )
    ).toBe('key_file_busy');
    expect(wrote).toBe(false);
    expect(sleeps.length).toBeGreaterThan(5);
    expect(sleeps.every((ms) => ms >= 10 && ms < 40)).toBe(true);
    expect(new Set(sleeps).size).toBeGreaterThan(1);
    expect(clock - 1_000_000).toBeLessThan(500 + 40);
  });

  test('a waiter goes ahead once the holder lets go', () => {
    plant(process.pid, Date.now(), 'releasing');
    let sleeps = 0;
    const store = new FileSecretStore(temporary.home, {
      waitMs: 5000,
      sleep: () => {
        if (++sleeps === 3) rmSync(lock);
      },
    });
    expect(store.update(() => ({ openai: 'v' }))).toBe(true);
    expect(sleeps).toBe(3);
    expect(contents()).toEqual({ openai: 'v' });
  });

  test('a change reads the file inside the lock', async () => {
    await withKeyFile({ openai: 'old' });
    plant(process.pid, Date.now(), 'releasing');
    const seen: unknown[] = [];
    const store = new FileSecretStore(temporary.home, {
      sleep: () => {
        // The other writer finishes while this one waits.
        writeFileSync(file, JSON.stringify({ openai: 'old', google: 'new' }), { mode: 0o600 });
        rmSync(lock);
      },
    });
    store.update((current) => {
      seen.push(current);
      return current;
    });
    expect(seen).toEqual([{ openai: 'old', google: 'new' }]);
  });

  test('a dead lock with a break guard beside it still ends within the bound, and neither file is removed', () => {
    const dead = deadPid();
    plant(dead, Date.now(), 'old');
    writeFileSync(`${lock}.break`, JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'stalled' }), {
      mode: 0o600,
    });
    const clock = fakeClock(500);
    const store = new FileSecretStore(temporary.home, {
      waitMs: 500,
      monotonic: clock.now,
      sleep: clock.sleep,
      isAlive: (pid) => pid !== dead,
    });
    expect(busyCode(() => store.update(() => ({})))).toBe('key_file_busy');
    expect(clock.sleeps.length).toBeGreaterThan(5);
    expect(clock.elapsed()).toBeLessThan(500 + 40);
    // Neither lock was taken over.
    expect(holder().nonce).toBe('old');
    expect(JSON.parse(readFileSync(`${lock}.break`, 'utf8')).nonce).toBe('stalled');
  });

  test('a lock path that reads as absent while it cannot be created still ends within the bound', async () => {
    // A link to nothing: creating the lock finds the name taken, reading it finds nothing.
    symlinkSync(join(temporary.home, 'nowhere'), lock);
    // In a child with a hard stop (15 s, far above the 300 ms bound), because a waiter that never
    // checks the bound spins without touching any seam, and a spinning loop cannot be interrupted from inside its own thread.
    const child = Bun.spawn([process.execPath, 'test/fixtures/wait-for-lock.ts', temporary.home, '300'], {
      stdout: 'pipe',
      stderr: 'pipe',
      cwd: join(import.meta.dir, '..'),
    });
    const stop = setTimeout(() => child.kill(), 15_000);
    const code = await child.exited;
    clearTimeout(stop);
    const output = (await new Response(child.stdout).text()).trim();
    expect(output).toBe('key_file_busy');
    expect(code).toBe(0);
  }, 30_000); // longer than the hard stop, so the test cannot time out before the child is stopped

  test("two recoverers cannot both get in: a dead lock and a dead break guard are left alone and no live lock is unlinked", async () => {
    // The reviewer's interleaving. A dead lock and a dead break guard are on disk. One waiter has
    // taken a new guard and is between checking the dead lock and removing it; the other
    // waiter's delayed removal of that guard lets a second process take the lock and start writing.
    const guard = `${lock}.break`;
    const deadPrimary = deadPid();
    const deadGuard = deadPid();
    plant(deadPrimary, Date.now(), 'old-primary');
    writeFileSync(guard, JSON.stringify({ pid: deadGuard, at: Date.now(), nonce: 'old-guard' }), { mode: 0o600 });
    const ready = join(temporary.home, 'taker-ready');
    const done = join(temporary.home, 'taker-done');
    let taker: ReturnType<typeof Bun.spawn> | undefined;
    const guardHolder = () => {
      try {
        return (JSON.parse(readFileSync(guard, 'utf8')) as { pid?: number }).pid;
      } catch {
        return undefined;
      }
    };
    const isAlive = (pid: number) => {
      if (pid === deadPrimary && guardHolder() === process.pid) {
        // The other waiter's delayed removal takes away the guard this waiter just took...
        rmSync(guard, { force: true });
        // ...and a second process now goes for the lock while this one is paused here.
        taker = Bun.spawn([process.execPath, 'test/fixtures/lock-taker.ts', temporary.home, ready, done, '1500', '600'], {
          stdout: 'pipe',
          stderr: 'pipe',
          cwd: join(import.meta.dir, '..'),
        });
        const until = Date.now() + 4000;
        while (!existsSync(ready) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
      return pid !== deadPrimary && pid !== deadGuard;
    };
    let entered = false;
    let overlapped = false;
    const outcome = busyCode(() =>
      withFileLock(
        lock,
        () => {
          entered = true;
          // Writing while the other process is inside its own change.
          overlapped = existsSync(ready) && !existsSync(done);
        },
        { waitMs: 800, isAlive }
      )
    );
    const takerOutput = taker ? (await new Response(taker.stdout as ReadableStream).text()).trim() : 'never started';
    if (taker) await taker.exited;

    expect(overlapped).toBe(false);
    expect(entered).toBe(false);
    expect(outcome).toBe('key_file_busy');
    expect(takerOutput === 'key_file_busy' || takerOutput === 'never started').toBe(true);
    // Neither the lock nor the guard was removed by anyone.
    expect(holder().nonce).toBe('old-primary');
    expect(existsSync(ready)).toBe(false);
  }, 20_000);

  test('releasing never removes a lock this process did not write', () => {
    // If the lock is removed and taken by someone else while a change runs, the end of the
    // change leaves the other holder's lock in place.
    withFileLock(lock, () => {
      rmSync(lock);
      plant(process.pid, Date.now(), 'someone-else');
    });
    expect(holder().nonce).toBe('someone-else');
  });

  test('the wait bound does not follow the wall clock: a clock stepping backward cannot extend it', () => {
    plant(process.pid);
    const monotonic = fakeClock(500);
    let wall = Date.now();
    let wallReads = 0;
    const store = new FileSecretStore(temporary.home, {
      waitMs: 500,
      monotonic: monotonic.now,
      sleep: monotonic.sleep,
      // Every reading is an hour earlier than the last one.
      now: () => {
        if (++wallReads > 5000) throw new Error('the wait followed the wall clock');
        wall -= 3_600_000;
        return wall;
      },
    });
    let error: { code?: string; detail?: string } = {};
    try {
      store.update(() => ({}));
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(error.code).toBe('key_file_busy');
    expect(monotonic.elapsed()).toBeLessThan(500 + 40);
    // A time in the past is not reported as an age.
    expect(error.detail ?? '').not.toMatch(/-?\d+ seconds/);
  });

  test('says plainly when the lock cannot be read, and names the remedy', () => {
    writeFileSync(lock, 'not a record', { mode: 0o600 });
    let error: { code?: string; detail?: string } = {};
    try {
      new FileSecretStore(temporary.home, { waitMs: 30 }).update(() => ({}));
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(error.code).toBe('key_file_busy');
    expect(error.detail).toContain('cannot be read');
    expect(error.detail).toContain(`remove ${lock}`);
    expect(error.detail).toContain('Check first that no Lumen process is running');
  });

  test('a lock record with no usable time is reported without an age', () => {
    for (const record of [{ pid: process.pid, nonce: 'a' }, { pid: process.pid, nonce: 'a', at: 'soon' }]) {
      writeFileSync(lock, JSON.stringify(record), { mode: 0o600 });
      let error: { code?: string; detail?: string } = {};
      try {
        new FileSecretStore(temporary.home, { waitMs: 30 }).update(() => ({}));
      } catch (caught) {
        error = caught as typeof error;
      }
      expect(error.code).toBe('key_file_busy');
      expect(error.detail).not.toMatch(/seconds/);
      expect(holder().nonce).toBe('a');
    }
  });

  test('a lock that cannot be created says so, and still fails closed', () => {
    // No hard links, no directory, or no permission all end here.
    let ran = false;
    let error: { code?: string; detail?: string } = {};
    try {
      withFileLock(join(temporary.home, 'missing', 'secrets.json.lock'), () => {
        ran = true;
      });
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(ran).toBe(false);
    expect(error.code).toBe('key_file_busy');
    expect(error.detail).toContain('could not be created');
    expect(error.detail).toContain('hard links');
  });
});

describe('the wait deadline', () => {
  test('a holder that lets go during the last pause does not let a late waiter in', () => {
    plant(process.pid, Date.now(), 'releasing-late');
    const clock = fakeClock(500);
    let ran = false;
    const store = new FileSecretStore(temporary.home, {
      waitMs: 500,
      monotonic: clock.now,
      // The pause ends after the deadline, and the holder lets go during it.
      sleep: () => {
        clock.sleep(1000);
        rmSync(lock);
      },
    });
    expect(
      busyCode(() =>
        store.update(() => {
          ran = true;
          return {};
        })
      )
    ).toBe('key_file_busy');
    expect(ran).toBe(false);
    expect(existsSync(lock)).toBe(false);
  });

  test('a lock taken after the deadline passed during its creation is released and not used', () => {
    plant(process.pid, Date.now(), 'about-to-go');
    // Reads: 1 sets the deadline, 2 is the check before the second attempt, 3 is after taking the lock.
    const reads = [0, 100, 600];
    let read = 0;
    let ran = false;
    const store = new FileSecretStore(temporary.home, {
      waitMs: 500,
      monotonic: () => reads[Math.min(read++, reads.length - 1)] as number,
      sleep: () => rmSync(lock),
    });
    expect(
      busyCode(() =>
        store.update(() => {
          ran = true;
          return { openai: 'v' };
        })
      )
    ).toBe('key_file_busy');
    expect(ran).toBe(false);
    expect(existsSync(lock)).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  test('the first attempt is immediate even with no time to wait', () => {
    const clock = fakeClock(0);
    const store = new FileSecretStore(temporary.home, { waitMs: 0, monotonic: clock.now });
    expect(store.update(() => ({ openai: 'v' }))).toBe(true);
  });
});
