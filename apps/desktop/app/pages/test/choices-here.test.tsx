import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { type ChoicesState, USUAL_LOCAL } from '../../src/shared/choices/calls';
import { useAppChoices } from '../src/ui/app/choices/choices-api';
import TasksSettings from '../src/ui/app/settings/tasks';
import { en } from '../src/ui/app/texts/choices';
import { I18nProvider } from '../src/ui/i18n';
import { drawn, pretendApp } from './pretend-app';

const { answer, settle } = pretendApp('choices.setHere');
const KEY = ['app-choices', 'state'];
const nobody: ChoicesState = {
  ...{ signedIn: false, known: null },
  here: { ...USUAL_LOCAL, 'tasks.volume': 'soft' },
};
const draw = (state: ChoicesState) => {
  const client = new QueryClient();
  client.setQueryData(KEY, state);
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={client}>
        <TasksSettings />
      </QueryClientProvider>
    </I18nProvider>
  );
};
const labels = (html: string) =>
  Object.entries(en)
    .filter(([key]) => /^choices\.tasks\.\w+$/.test(key))
    .map(([key, label]) => ({ key, at: html.indexOf(label) }))
    .sort((one, other) => one.at - other.at);

test('without an account Tasks has the same rows in the same order', () => {
  const html = draw(nobody);
  const rows = labels(html);
  expect(rows.every(({ at }) => at >= 0)).toBe(true);
  const signedIn = labels(draw({ ...nobody, signedIn: true }));
  expect(rows.map(({ key }) => key)).toEqual(signedIn.map(({ key }) => key));
  expect(html).toContain(en['choices.here']);
  // Only drafts need an account, and the row says why.
  expect(html.split(`${en['choices.signInNow']}</button>`).length).toBe(2);
  expect(html).toContain(en['choices.tasks.drafts.signIn']);
  expect(html).not.toContain(en['choices.unknown']);
  expect(html).not.toContain(' disabled=""');
});

test('a choice of this Mac counts at once, without internet', async () => {
  const look = drawn(KEY, nobody, () => useAppChoices('tasks'));
  expect(look().valueOf('tasks.volume')).toBe('soft');
  expect(look().isReady('tasks.volume')).toBe(true);
  expect(look().isReady('tasks.drafts')).toBe(false);
  expect(look().failure).toBeNull();
  look().choose('tasks.volume', 'bold');
  await settle();
  expect(look().isSaving('tasks.volume')).toBe(true);
  await answer(0, {
    ok: true,
    value: { ...nobody.here, 'tasks.volume': 'bold' },
  });
  expect(look().valueOf('tasks.volume')).toBe('bold');
  expect(look().isSaving('tasks.volume')).toBe(false);
  expect(look().signedIn).toBe(false);
});

test('one that could not be saved goes back', async () => {
  const look = drawn(KEY, nobody, () => useAppChoices('tasks'));
  look().choose('tasks.sounds', 'no');
  await settle();
  expect(look().valueOf('tasks.sounds')).toBe('no');
  await answer(0, { ok: false, why: 'failed' });
  expect(look().valueOf('tasks.sounds')).toBe('yes');
});
