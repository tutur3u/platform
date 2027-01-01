import { afterAll, beforeAll, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { workspaceSource } from '../src/ui/places/workspace-source';
const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  innerWidth: 360,
  tuturuuu: {onClear: () => () => {}, onChange: () => () => {}},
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
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
import type { Fields, Row, Source } from '../../src/shared/places/contract';

function fixture(app: string) {
  const source = workspaceSource(app, {
    is: 'workspace', word: 'one', name: 'Fixture',
  }, async () => ({ ok: false, why: 'failed' }));
  return { ...source, onNews: () => () => {} };
}

function row(kind: string, fields: Fields): Row {
  return {kind, fields, seen: 'one', id: 'one', locked: {}, cannot: {}, inTrash: false};
}

async function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(label)
  );
  expect(button).toBeDefined();
  button!.click();
  await settle();
}

test('CMS shows disabled sections, unnamed entries and unavailable access', async () => {
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('../src/ui/i18n');
  const { WorkspaceCms } = await import('../src/ui/routes/cms/workspace');
  const root = createRoot(document.getElementById('root') as never);
  const source: Source = {
    ...fixture('cms'),
    async list(name) {
      const item = name === 'collections'
        ? row('collection', { title: 'Section', enabled: false })
        : row('entry', { title: '', status: 'draft' });
      return { is: 'here', value: {rows: [item], next: null} };
    },
  };
  try {
    root.render(<I18nProvider><WorkspaceCms source={source} /></I18nProvider>);
    await settle();
    expect(document.body.textContent).toContain('Off');
    await click('Section');
    expect(document.body.textContent).toContain('Untitled');
    expect(document.body.textContent).toContain('Draft');
    const denied: Source = {
      ...source, list: async () => ({ is: 'closed', why: 'no-access' }),
    };
    root.render(<I18nProvider><WorkspaceCms key="denied" source={denied} /></I18nProvider>);
    await settle();
    expect(document.body.textContent).toContain('CMS may not be set up here or you may not have access.');
    expect(document.body.textContent).toContain('Open on the website');
  } finally {
    root.unmount();
    await settle();
  }
}, 10000);

test('a narrow directory distinguishes hidden and empty fields and offers a way back', async () => {
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('../src/ui/i18n');
  const { WorkspacePeople } = await import('../src/ui/routes/contacts/workspace');
  const root = createRoot(document.getElementById('root') as never);
  // Linkedom has no layout. Give the virtual list a phone-sized viewport.
  const proto = window.HTMLElement.prototype;
  const sizes = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({offsetWidth: 360, offsetHeight: 480, scrollTop: 0})) {
    sizes.set(key, Object.getOwnPropertyDescriptor(proto, key));
    Object.defineProperty(proto, key, { configurable: true, writable: true, value });
  }
  const pages: number[] = [];
  const hidden = row('person', { nameHidden: true, privateHidden: true });
  const empty = {...row('person', { nameHidden: false, privateHidden: false, email: '' }), id: 'two'};
  const source: Source = {
    ...fixture('contacts'),
    async list(_name, given) {
      const from = Number(given?.from);
      pages.push(from);
      return {is: 'here', value: from ? {rows: [], next: null} : {rows: [hidden, empty], next: '50'}};
    },
    async read(_kind, id) {
      return { is: 'here', value: id === hidden.id ? hidden : empty };
    },
  };
  try {
    root.render(<I18nProvider><WorkspacePeople source={source} /></I18nProvider>);
    await settle();
    expect(document.body.textContent).toContain('Name hidden');
    expect(document.body.textContent).toContain('Unnamed person');
    await click('Next');
    expect(document.body.textContent).toContain('There are no people on this page.');
    await click('Previous');
    expect(pages).toEqual([0, 50, 0]);
    await click('Name hidden');
    const section = document.querySelector('section')!;
    expect(section.classList.contains('hidden')).toBe(true);
    const details = document.querySelector('[data-page]')!;
    expect(details.textContent).toContain('Some details are hidden');
    expect(details.textContent).toContain('Open on the website');
    details.querySelector('button')!.click();
    await settle();
    expect(section.classList.contains('hidden')).toBe(false);
    await click('Unnamed person');
    expect(details.textContent).not.toContain('Some details are hidden');
  } finally {
    root.unmount();
    await settle();
    for (const [key, descriptor] of sizes) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else Reflect.deleteProperty(proto, key);
    }
  }
}, 12000);
