import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Event, parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { en } from '../src/ui/app/texts/cms';
import { I18nProvider } from '../src/ui/i18n';
import { EntryEditor } from '../src/ui/routes/cms/entry-editor';
import {
  type CmsField,
  type EntryContent,
  emptyEntry,
  type Kept,
  LONGEST,
  type SectionContent,
} from '../src/ui/routes/cms/model';
import { SectionEditor } from '../src/ui/routes/cms/section-editor';
import type { Leaving } from '../src/ui/routes/cms/use-sheet';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body></body></html>'
);
interface Sent {
  title: string;
  content: object;
}
/** Every text that went to this Mac. */
let sent: Sent[] = [];
const call = (name: string, given: object): Promise<OwnAnswer> => {
  if (name !== 'changeSeen')
    return Promise.resolve({ ok: false, why: 'failed' });
  const { id, seen, fields } = given as {
    id: string;
    seen: number;
    fields: Sent;
  };
  sent.push(fields);
  return Promise.resolve({ ok: true, value: { id, changed_at: seen + 1 } });
};
const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  HTMLFormElement: window.HTMLFormElement,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (timer: number) => clearTimeout(timer),
  // The made-up window looks here for what it doesn't have.
  tuturuuu: { call },
};
const before = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  }
});
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});

const own = (key: string, type: CmsField['type']): CmsField => ({
  key,
  label: `Own ${key}`,
  description: '',
  scope: 'metadata',
  type,
  required: false,
  options: [],
});
const section: Kept<SectionContent> = {
  id: 'tea',
  title: 'Tea notes',
  parent: null,
  changed_at: 1,
  content: {
    format: 1,
    slug: 'tea-notes',
    type: 'custom',
    description: '',
    body: true,
    fields: [own('line', 'string'), own('text', 'markdown')],
  },
};
const entry: Kept<EntryContent> = {
  ...emptyEntry(),
  id: 'oolong',
  title: 'Oolong harvest',
  parent: 'tea',
  changed_at: 1,
};

/** One of the two editors, with what a person can do in it. */
async function open(
  draw: (place: Parameters<typeof EntryEditor>[0]['place']) => ReactNode
) {
  sent = [];
  // It looks for the page as soon as it is loaded.
  const { createRoot } = await import('react-dom/client');
  const box = document.createElement('div');
  document.body.append(box);
  const sheets = { current: new Map<number, Leaving>() };
  const root = createRoot(box as never);
  root.render(
    <I18nProvider>
      {draw({ number: 1, sheets, onSaved: () => {} })}
    </I18nProvider>
  );
  const drawn = () => new Promise((resolve) => setTimeout(resolve, 60));
  await drawn();
  const field = (label: string) => {
    const id = [...box.querySelectorAll('label')]
      .find((one) => one.textContent === label)
      ?.getAttribute('for');
    const found = id
      ? document.getElementById(id)
      : box.querySelector(`input[aria-label="${label}"]`);
    if (!found) throw new Error(`No field ${label}`);
    return found as unknown as { value: string } & Record<string, unknown>;
  };
  return {
    text: (label: string) => field(label).value,
    /** As React hears it: the made-up field has no keyboard, and it cuts nothing itself. */
    async paste(label: string, text: string) {
      const one = field(label);
      const key = Object.keys(one).find((name) =>
        name.startsWith('__reactProps$')
      );
      const props = key && (one[key] as Record<string, unknown>);
      if (!props) throw new Error('No field to paste into');
      // A real field would cut the text here, without a word.
      expect(props.maxLength).toBeUndefined();
      (props.onChange as (event: object) => void)({ target: { value: text } });
      await drawn();
    },
    says: () =>
      [...box.querySelectorAll('[role=status]')]
        .map((one) => one.textContent)
        .join(' '),
    async discard() {
      const button = box.querySelector('[role=status] button');
      if (!button) throw new Error('Nothing to discard');
      button.dispatchEvent(new Event('click', { bubbles: true }) as never);
      await drawn();
    },
    /** What the page asks before anything else opens. */
    async mayLeave() {
      const may = await sheets.current.get(1)!.flush();
      await drawn();
      return may;
    },
    async close() {
      root.unmount();
      await drawn();
      box.remove();
    },
  };
}
const openEntry = () =>
  open((place) => (
    <EntryEditor
      first={entry}
      section={section}
      isSectionGone={false}
      place={place}
      onBack={() => {}}
      onRemove={() => Promise.resolve()}
      onClose={() => {}}
    />
  ));
const openSection = () =>
  open((place) => (
    <SectionEditor
      first={section}
      place={place}
      onBack={() => {}}
      onRemove={() => Promise.resolve()}
      onClose={() => {}}
    />
  ));
const over = (count: number) =>
  en['cms.tooLong'].replace('{count}', String(count));

for (const [name, start, fields] of [
  [
    'content',
    openEntry,
    {
      [en['cms.title']]: LONGEST.title,
      [en['cms.slug']]: LONGEST.slug,
      [en['cms.subtitle']]: LONGEST.title,
      [en['cms.summary']]: LONGEST.summary,
      [en['cms.body']]: LONGEST.body,
      'Own line': LONGEST.summary,
      'Own text': LONGEST.summary,
    },
  ],
  [
    'a section',
    openSection,
    {
      [en['cms.sectionName']]: LONGEST.title,
      [en['cms.slug']]: LONGEST.slug,
      [en['cms.sectionHint']]: LONGEST.hint,
    },
  ],
] as const)
  for (const [label, most] of Object.entries(fields))
    test(`${name}, ${label}: a text that is too long stays whole and unsaved`, async () => {
      const editor = await start();
      const fits = 'a'.repeat(most);
      // Not compared as texts: a difference would fill the log.
      const holds = (text: string) => editor.text(label) === text;
      await editor.paste(label, `${fits}bcd`);
      expect(holds(`${fits}bcd`)).toBe(true);
      expect(editor.says()).toContain(over(3));
      expect(await editor.mayLeave()).toBe(false);
      expect(sent).toEqual([]);
      // With just enough room it is saved, to its last character.
      await editor.paste(label, fits);
      expect(editor.says()).not.toContain(over(3));
      expect(await editor.mayLeave()).toBe(true);
      expect(JSON.stringify(sent.at(-1)).includes(`"${fits}"`)).toBe(true);
      // Or somebody gives it up, and the last one that fits is back.
      await editor.paste(label, `${fits}b`);
      expect(editor.says()).toContain(over(1));
      await editor.discard();
      expect(holds(fits)).toBe(true);
      expect(await editor.mayLeave()).toBe(true);
      await editor.close();
    });

test('one text that is too long keeps no other field from being saved', async () => {
  const editor = await openEntry();
  await editor.paste(en['cms.summary'], 'a'.repeat(LONGEST.summary + 1));
  await editor.paste(en['cms.subtitle'], 'Picked by hand');
  expect(await editor.mayLeave()).toBe(false);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.content).toMatchObject({
    subtitle: 'Picked by hand',
    summary: '',
  });
  expect(editor.says()).toContain(en['cms.fieldWaits']);
  await editor.close();
});

test('no field that is saved gets a limit that cuts', () => {
  const folder = join(import.meta.dir, '../src/ui/routes/cms');
  const cuts = readdirSync(folder).flatMap((name) => {
    const text = readFileSync(join(folder, name), 'utf8');
    return [...text.matchAll(/maxLength=\S+/g)].map(
      ([one]) => `${name} ${one}`
    );
  });
  // The words of the search in the list are never saved.
  expect(cuts).toEqual(['index.tsx maxLength={200}']);
});
