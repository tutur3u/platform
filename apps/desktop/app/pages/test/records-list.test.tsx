import { afterAll, beforeAll, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { I18nProvider } from '../src/ui/i18n';
import type { Summary } from '../src/ui/routes/records/calls';
import { RecordList } from '../src/ui/routes/records/list';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const before = new Map<string, PropertyDescriptor | undefined>();
const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
};
beforeAll(() => {
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});
// React may keep back for 300 ms what comes after a wait.
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

const row = (title: string): Summary => ({
  id: title,
  title,
  collectionId: 'fruit',
  updatedAt: 1,
});

test('records that are read again in place are shown without a search', async () => {
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root') as never);
  const show = async (...titles: string[]) => {
    root.render(
      <I18nProvider>
        <RecordList
          q=""
          catalogue={{ collections: [], records: titles.map(row) }}
          fail={() => {
            throw new Error('Unexpected read');
          }}
        />
      </I18nProvider>
    );
    await settle();
    return [...document.querySelectorAll('li .font-medium')].map(
      (it) => it.textContent
    );
  };
  expect(await show('Apple', 'Pear')).toEqual(['Apple', 'Pear']);
  expect(await show('Apple', 'Pear', 'Plum')).toEqual([
    'Apple',
    'Pear',
    'Plum',
  ]);
  expect(await show('Plum')).toEqual(['Plum']);
  root.unmount();
  await settle();
});
