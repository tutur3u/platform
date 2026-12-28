import { expect, test } from 'bun:test';
import { onceAtATime } from '../src/ui/routes/own-notes/once';

test('many questions during one answer make one more, and never two at a time', async () => {
  let [running, most, count] = [0, 0, 0];
  const ask = onceAtATime(async () => {
    running += 1;
    count += 1;
    most = Math.max(most, running);
    await Bun.sleep(5);
    running -= 1;
  });
  const first = ask();
  await Bun.sleep(1);
  await Promise.all([first, ask(), ask(), ask()]);
  expect([count, most]).toEqual([2, 1]);
  await ask();
  expect(count).toBe(3);
});
test('after a failure it can be asked again', async () => {
  let count = 0;
  const ask = onceAtATime(async () => {
    count += 1;
    if (count === 1) throw new Error('locked');
  });
  await ask().catch(() => {});
  await ask();
  expect(count).toBe(2);
});
