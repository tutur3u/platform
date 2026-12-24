import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runRegistries } from './cli';
import { scanClientMessages } from './client-messages';

let root = '';
const write = (path: string, content: string) => {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};
const messages = (locale: string, value: object) =>
  write(`apps/demo/messages/${locale}.json`, JSON.stringify(value));
const scan = (config = {}) =>
  scanClientMessages(join(root, 'apps/demo'), { out: 'groups.ts', ...config });

const TEXTS = {
  admin: { title: 'Admin' },
  common: { save: 'Save' },
  dialog: { close: 'Close' },
  menu: { home: 'Home' },
  server: { title: 'Server' },
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'client-messages-'));
  messages('en', TEXTS);
  messages('vi', TEXTS);
  write(
    'packages/kit/package.json',
    JSON.stringify({
      name: '@demo/kit',
      exports: { './*': { types: './dist/*.d.ts', default: './dist/*.js' } },
    })
  );
  write(
    'packages/kit/src/dialog.tsx',
    `import { useTranslations } from 'next-intl';
     export const Dialog = () => useTranslations('dialog')('close');`
  );
  write(
    'apps/demo/src/app/page.tsx',
    `import { Button } from './button';
     import { useTranslations } from 'next-intl';
     export default function Page() { const t = useTranslations('server'); return <Button label={t('title')} />; }`
  );
  write(
    'apps/demo/src/app/button.tsx',
    `'use client';
     import { useTranslations } from 'next-intl';
     import { save } from './actions';
     import type { Never } from './not-a-file';
     export function Button() { const t = useTranslations('common'); import('@demo/kit/dialog'); return t('save'); }`
  );
  write(
    'apps/demo/src/app/actions.ts',
    `'use server';
     export async function save() { useTranslations('admin'); }`
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('scanClientMessages', () => {
  it('keeps the groups of browser code and leaves out server-only ones', () => {
    expect(scan()).toEqual({ groups: ['common', 'dialog'], errors: [] });
  });

  it('keeps a group whose full key a server file hands to the browser', () => {
    write('apps/demo/src/app/nav.ts', `export const nav = ['menu.home'];`);
    expect(scan().groups).toContain('menu');
  });

  it('treats route modules as browser code', () => {
    write(
      'apps/demo/src/routes/index.tsx',
      `export const Route = () => useTranslations('admin')('title');`
    );
    expect(scan().groups).toContain('admin');
  });

  it.each([
    'menu.test.tsx',
    'menu.spec.ts',
    'menu.stories.tsx',
    'menu.test.fixtures.ts',
    'menu.d.ts',
    'menu.d.mts',
  ])('leaves out %s, which no browser loads', (file) => {
    const code = `'use client'; useTranslations('menu');`;
    write(`apps/demo/src/app/${file}`, code);
    expect(scan().groups).not.toContain('menu');
    // The same code in a file that ships does count.
    write('apps/demo/src/app/menu.d.tsx', code);
    expect(scan().groups).toContain('menu');
  });

  it.each(['en', 'vi'])('fails when a text is missing in %s', (locale) => {
    messages(locale, { ...TEXTS, common: {} });
    expect(scan().errors).toEqual([
      `apps/demo/src/app/button.tsx: 'common.save' is missing in ${locale}.json`,
    ]);
    const { dialog: _, ...rest } = TEXTS;
    messages(locale, rest);
    expect(scan().errors).toContain(
      `packages/kit/src/dialog.tsx: 'dialog' is missing in ${locale}.json`
    );
  });

  it('checks a text against the translator of its own block', () => {
    write(
      'apps/demo/src/app/two.tsx',
      `'use client';
       export const One = () => { const t = useTranslations('common'); return t('save'); };
       export const Two = () => { const t = useTranslations('dialog'); return <a>{t('close')}</a>; };
       export const Row = ({ t }) => t('other.key');
       export const Bad = () => { const t = useTranslations('menu'); return t('save'); };`
    );
    expect(scan().errors).toEqual([
      "apps/demo/src/app/two.tsx: 'menu.save' is missing in en.json",
      "apps/demo/src/app/two.tsx: 'menu.save' is missing in vi.json",
    ]);
  });

  it('fails on a computed name until its groups are listed', () => {
    const file = 'apps/demo/src/app/grid.tsx';
    write(
      file,
      `'use client';
       export const Grid = ({ name }) => useTranslations(name as never)('title');`
    );
    expect(scan().errors).toEqual([
      expect.stringContaining(`${file}: useTranslations(name as never)`),
    ]);
    expect(scan({ computed: { [file]: ['admin'] } })).toEqual({
      groups: ['admin', 'common', 'dialog'],
      errors: [],
    });
  });

  it('fails on what it cannot follow', () => {
    write(
      'apps/demo/src/app/all.tsx',
      `'use client';
       import { x } from './gone';
       export const all = () => useMessages();`
    );
    expect(scan().errors).toEqual([
      "apps/demo/src/app/all.tsx: cannot follow import './gone'",
      'apps/demo/src/app/all.tsx: useMessages reads every group in the browser',
    ]);
  });
});

describe('start-bridge-routes with clientMessages', () => {
  it('writes the list and fails only when a needed group is not on it', () => {
    const app = join(root, 'apps/demo');
    write(
      'apps/demo/start-bridge.routes.json',
      JSON.stringify({
        api: null,
        pages: { out: 'pages.gen.ts' },
        clientMessages: { out: 'groups.ts' },
      })
    );
    expect(runRegistries(app, 'generate')).toEqual([]);
    expect(runRegistries(app, 'check')).toEqual([]);
    write('apps/demo/groups.ts', '  "common",\n  "dialog",\n  "menu",\n');
    expect(runRegistries(app, 'check')).toEqual([]);
    write('apps/demo/groups.ts', '  "common",\n');
    expect(runRegistries(app, 'check')).toEqual([
      expect.stringContaining('groups.ts: the browser needs dialog;'),
    ]);
  });
});
