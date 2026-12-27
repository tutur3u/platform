import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import { ChoiceGrid } from '../src/ui/app/look/choice-grid';
import {
  SettingsRow,
  SettingsSection,
} from '../src/ui/components/settings-section';
import { I18nProvider } from '../src/ui/i18n';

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
afterAll(async () => {
  // React still has work of its own after the last page is gone.
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});

async function draw(what: ReactNode) {
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root') as never);
  root.render(<I18nProvider>{what}</I18nProvider>);
  await new Promise((resolve) => setTimeout(resolve, 100));
  return root;
}
const all = (selector: string) => [...document.querySelectorAll(selector)];

test('only a setting that was changed has an arrow back, and it runs', async () => {
  let restored = 0;
  const root = await draw(
    <SettingsSection title="Reading">
      <SettingsRow
        label="Text size"
        reset={{ name: 'Text size', run: () => void (restored += 1) }}
      >
        <button type="button">120%</button>
      </SettingsRow>
      <SettingsRow label="Reduce motion" reset={false}>
        <button type="button">Off</button>
      </SettingsRow>
      <SettingsRow wide label="Theme" action={<a href="#/all">All</a>}>
        <p>Pictures</p>
      </SettingsRow>
    </SettingsSection>
  );
  const arrows = all('.settings-row-reset');
  expect(arrows.map((arrow) => arrow.getAttribute('aria-label'))).toEqual([
    'Reset: Text size',
  ]);
  arrows[0]?.dispatchEvent(new window.Event('click', { bubbles: true }));
  expect(restored).toBe(1);
  expect(all('.settings-row').length).toBe(3);
  expect(all('.settings-row-wide .settings-row-head a').length).toBe(1);
  root.unmount();
});

test('Enter that is held on the arrow does not press the control as well', async () => {
  const root = await draw(
    <SettingsRow label="Text size" reset={{ name: 'Text size', run() {} }}>
      <button type="button" id="control">
        120%
      </button>
    </SettingsRow>
  );
  let moved = 0;
  const control = document.getElementById('control');
  if (control) control.focus = () => void (moved += 1);
  const [arrow] = all('.settings-row-reset');
  const send = (
    type: string,
    target: { dispatchEvent(event: Event): boolean }
  ) =>
    target.dispatchEvent(
      Object.assign(new window.Event(type, { bubbles: true }), { key: 'Enter' })
    );
  send('keydown', arrow!);
  send('click', arrow!);
  expect(moved).toBe(0);
  send('keyup', document);
  expect(moved).toBe(1);
  // With the mouse it moves at once, and only then.
  send('keyup', arrow!);
  send('click', arrow!);
  expect(moved).toBe(2);
  send('keyup', document);
  expect(moved).toBe(2);
  root.unmount();
});

test('only the look can be put back with one press', () => {
  // Never on the lock, the account, models, memory or updates: one press could turn a protection off or send data elsewhere.
  const folder = new URL('../src/ui/', import.meta.url);
  const found = readdirSync(folder, { recursive: true })
    .map(String)
    .filter(
      (file) =>
        file.endsWith('.tsx') &&
        /\s(?:reset|restore)=\{/.test(
          readFileSync(new URL(file, folder), 'utf8')
        )
    );
  expect(found.sort()).toEqual([
    'app/settings/app-icon.tsx',
    'app/settings/appearance.tsx',
    'app/settings/customize.tsx',
  ]);
});

test('the chosen picture is marked for the eye and for a screen reader', async () => {
  const chosen: string[] = [];
  const root = await draw(
    <ChoiceGrid
      label="Theme"
      ids={['peach', 'matcha', 'mango', 'paper']}
      chosen="matcha"
      columns={4}
      nameOf={(id) => id}
      picture={(id) => <i>{id}</i>}
      onChoose={(id) => void chosen.push(id)}
    />
  );
  const pressed = all('button[aria-pressed="true"]');
  expect(pressed.map((it) => it.getAttribute('data-choice'))).toEqual([
    'matcha',
  ]);
  expect(all('.choice-grid-name svg').length).toBe(1);
  expect(pressed[0]?.querySelector('.choice-grid-name svg')).not.toBeNull();
  for (const id of ['matcha', 'paper'])
    document
      .querySelector(`[data-choice="${id}"]`)
      ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  // The one that is chosen already changes nothing.
  expect(chosen).toEqual(['paper']);
  root.unmount();
});
