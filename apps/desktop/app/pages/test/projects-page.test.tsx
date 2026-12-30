import { expect, test } from 'bun:test';
import Projects from '../src/ui/app/settings/projects';
import { en, vi } from '../src/ui/app/texts/lumen-rows';
import { lumenPage } from './lumen-rows-page';

const garden = { id: 'p1', name: 'Garden', isSample: false };
const bakery = { id: 'p2', name: 'Bakery', isSample: false };
const state = {
  opens: 'p1' as string | null,
  code: null as string | null,
};
const { app, mount } = lumenPage();
const answer = (name: string) => ({
  ok: true,
  value:
    name === 'lumenSettings.projects'
      ? {
          value: {
            workspaces: [{ id: 'w1', name: 'Home', projects: [garden, bakery] }],
            ...{ opens: state.opens, start: 'first' },
            deleted: [
              { id: 'p3', name: 'Old', workspace: 'Home', until: null },
              { id: 'p4', name: 'Older', workspace: 'Home', until: 1.8e12 },
            ],
          },
        }
      : state.code
        ? { code: state.code }
        : { value: null },
});
const changes = () =>
  app.asked.filter(({ name }) => name.startsWith('projects.'));

test('it shows the project in use, and opens or restores another by its id', async () => {
  app.answer = answer;
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    app.navigator.language = language;
    const page = await mount(Projects);
    await page.until(words['lumenRows.opens']);
    expect(page.html()).toContain(words['lumenRows.opens']);
    await page.until(words['lumenRows.project.deleted']);
    expect(page.html()).toContain(words['lumenRows.project.deleted']);
    await page.until('2027');
    expect(page.html()).toContain('2027');
    await page.press(words['lumenRows.project.open']);
    await page.press(words['lumenRows.project.restore']);
    expect(changes()).toEqual([
      { name: 'projects.open', values: { id: 'p2' } },
      { name: 'projects.restore', values: { id: 'p3' } },
    ]);
    await page.until(words['lumenRows.done.restored']);
    expect(page.html()).toContain(words['lumenRows.done.restored']);
    await page.end();
  }
}, 20_000);

test('with none in use every project can be opened', async () => {
  app.navigator.language = 'en';
  app.answer = answer;
  state.opens = null;
  const page = await mount(Projects);
  expect(page.html()).not.toContain(en['lumenRows.opens']);
  await page.press(en['lumenRows.project.open']);
  expect(changes()).toEqual([{ name: 'projects.open', values: { id: 'p1' } }]);
  state.opens = 'p1';
  await page.end();
});

test('a change that did not work says why, in words of its own', async () => {
  app.navigator.language = 'en';
  app.answer = answer;
  for (const code of [
    ...(['busy', 'limit_reached', 'project_changed', 'unknown'] as const),
    'project_unavailable' as const,
    ...(['unsaved', 'workspace_duplicate', 'workspace_invalid_name'] as const),
    ...(['workspace_last', 'workspace_missing'] as const),
  ]) {
    state.code = code;
    const page = await mount(Projects);
    await page.press(en['lumenRows.project.open']);
    await page.until(en[`lumenRows.change.${code}`]);
    expect(page.html()).toContain(en[`lumenRows.change.${code}`]);
    await page.end();
  }
  state.code = null;
}, 30_000);

test('a lost reply is not called a failure, and nothing is sent again', async () => {
  app.navigator.language = 'en';
  app.answer = (name) => {
    if (name.startsWith('projects.')) throw new Error('lost');
    return answer(name);
  };
  const page = await mount(Projects);
  await page.press(en['lumenRows.project.restore']);
  await page.until(en['lumenRows.change.unknown']);
  expect(page.html()).toContain(en['lumenRows.change.unknown']);
  expect(page.html()).not.toContain(en['lumenRows.change.failed']);
  expect(changes()).toHaveLength(1);
  await page.end();
});

test('a new project has a field with a name and an example', async () => {
  app.navigator.language = 'en';
  app.answer = answer;
  const page = await mount(Projects);
  await page.press(en['lumenRows.project.new']);
  await page.until(en['lumenRows.project.name']);
  expect(page.html()).toContain(en['lumenRows.project.name']);
  await page.until(en['lumenRows.project.example']);
  expect(page.html()).toContain(en['lumenRows.project.example']);
  expect(changes()).toEqual([]);
  await page.end();
});
