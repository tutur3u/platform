import { expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { hasNoAnswer } from '../src/ui/app/settings/saving';

test('a failure stays in sight while the account is asked again', async () => {
  const answers: ((works: boolean) => void)[] = [];
  const client = new QueryClient();
  const asked = new QueryObserver(client, {
    queryKey: ['account'],
    queryFn: () =>
      new Promise<string>((resolve, reject) =>
        answers.push((works) =>
          works ? resolve('known') : reject(new Error('failed'))
        )
      ),
    networkMode: 'always',
    retry: false,
  });
  const stop = asked.subscribe(() => {});
  const now = () => asked.getCurrentResult();
  const answer = async (works: boolean) => {
    answers.shift()?.(works);
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  expect(hasNoAnswer(now())).toBe(false);
  await answer(false);
  expect(hasNoAnswer(now())).toBe(true);

  void asked.refetch();
  expect(now().isFetching).toBe(true);
  expect(hasNoAnswer(now())).toBe(true);
  await answer(true);
  expect(hasNoAnswer(now())).toBe(false);

  // An answer that is known already doesn't hide that the next one failed.
  void asked.refetch();
  expect(hasNoAnswer(now())).toBe(false);
  await answer(false);
  expect(hasNoAnswer(now())).toBe(true);
  stop();
});
