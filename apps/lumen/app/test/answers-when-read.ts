import { spyOn } from 'bun:test';

const sleep = Bun.sleep;

/**
 * "Read it anyway", also for a file that its name closed, answers after two seconds at most, read or not. On a busy computer
 * that is too soon for a test that looks at the record next. With this the answer comes once the file was read, and
 * says why when it could not be. One that is not read after `most` fails the test. Gives what takes it back.
 */
export function answersWhenRead(most = 45_000) {
  const spy = spyOn(Bun, 'sleep').mockImplementation((ms) => typeof ms === 'number' && ms >= 1_000
    ? sleep(most).then(() => { throw new Error(`The file was not read within ${most} ms.`); }) : sleep(ms));
  return () => { spy.mockRestore(); };
}
