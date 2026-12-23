import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, expect, test } from 'bun:test';
import { closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { type Computer, findOtherData } from '../src/data/other-data';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { otherDataRoutes } from '../src/server/other-data-routes';
import { browserPage } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const base = mkdtempSync(join(tmpdir(), 'lumen-other-data-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

let count = 0;
function computer(platform: NodeJS.Platform = 'darwin', env: Computer['env'] = {}): Computer {
  const home = join(base, String(count++));
  mkdirSync(home);
  return { home, platform, env };
}
function database(path: string, seconds: number, text = 'invented') {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'lumen.db'), text);
  utimesSync(join(path, 'lumen.db'), seconds, seconds);
  return path;
}
const listing = (root: string) => readdirSync(root, { recursive: true, withFileTypes: true })
  .map((entry) => join(entry.parentPath, entry.name)).sort()
  .map((path) => {
    const file = openSync(path, 'r');
    try {
      const info = fstatSync(file);
      return [path, info.mtimeMs, info.size, info.isFile() ? readFileSync(file, 'utf8') : ''];
    } finally { closeSync(file); }
  });

test('finds the data of other Lumens on a Mac, the last used first, and changes nothing', () => {
  const mac = computer();
  const support = join(mac.home, 'Library', 'Application Support');
  const own = database(join(support, 'Lumen', 'data'), 9_000);
  const preview = database(join(support, 'Lumen Preview made-up', 'data'), 2_000);
  const line = database(join(mac.home, '.lumen'), 1_000);
  writeFileSync(join(line, 'lumen.db-wal'), 'newer');
  utimesSync(join(line, 'lumen.db-wal'), 3_000, 3_000);
  database(join(support, 'Notes', 'data'), 5_000);
  database(join(support, 'Lumen Empty', 'data'), 5_000, '');
  mkdirSync(join(support, 'Lumen Bare'));
  const before = listing(mac.home);
  expect(findOtherData(own, mac)).toEqual([{ path: line, changedAt: 3_000_000 }, { path: preview, changedAt: 2_000_000 }]);
  expect(listing(mac.home)).toEqual(before);
});

test('never follows a link', () => {
  const mac = computer();
  const support = join(mac.home, 'Library', 'Application Support');
  const real = database(join(mac.home, 'elsewhere', 'data'), 1_000);
  mkdirSync(join(support, 'Lumen B'), { recursive: true });
  mkdirSync(join(support, 'Lumen C', 'data'), { recursive: true });
  symlinkSync(dirname(real), join(support, 'Lumen A'));
  symlinkSync(real, join(support, 'Lumen B', 'data'));
  symlinkSync(join(real, 'lumen.db'), join(support, 'Lumen C', 'data', 'lumen.db'));
  symlinkSync(real, join(mac.home, '.lumen'));
  expect(findOtherData(join(mac.home, 'own'), mac)).toEqual([]);
});

test('looks in the usual places on Windows and Linux', () => {
  const windows = computer('win32');
  const roaming = database(join(windows.home, 'AppData', 'Roaming', 'Lumen', 'data'), 2_000);
  const local = database(join(windows.home, 'AppData', 'Local', 'Lumen Preview x', 'data'), 1_000);
  expect(findOtherData('', windows).map(({ path }) => path)).toEqual([roaming, local]);
  const linux = computer('linux');
  const moved = join(linux.home, 'moved');
  linux.env.XDG_DATA_HOME = moved;
  const config = database(join(linux.home, '.config', 'Lumen', 'data'), 2_000);
  const data = database(join(moved, 'Lumen', 'data'), 1_000);
  expect(findOtherData('', linux).map(({ path }) => path)).toEqual([config, data]);
});

test('only a Lumen without data of its own is told', () => {
  const mac = computer();
  const path = database(join(mac.home, '.lumen'), 1_000);
  const store = new Store(openDatabase(':memory:'));
  const ask = () => otherDataRoutes(join(mac.home, 'own'), store, mac)[0]!.handle({} as never);
  expect(ask()).toEqual([{ path, changedAt: 1_000_000 }]);
  const { id } = store.createCollection({ name: 'Mine', fields: [{ key: 'title', label: 'Title', type: 'text' }] } as never);
  store.createRecords(id, [{ title: 'One' }]);
  expect(ask()).toEqual([]);
});

test('the start page says where the data is and that nothing was changed, in both languages', async () => {
  const { I18nProvider, useI18n } = await import('../src/ui/i18n');
  const { OtherData, otherDataQuery } = await import('../src/ui/components/other-data');
  const shown = async (found: { path: string; changedAt: number }[], language: 'en' | 'vi') => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(otherDataQuery.queryKey, found);
    function Shown() {
      const { setLanguage, language: now } = useI18n();
      if (now !== language) queueMicrotask(() => setLanguage(language));
      return <OtherData />;
    }
    const place = page.document.createElement('div');
    page.document.body.append(place);
    const root = createRoot(place as unknown as Element);
    await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><Shown /></I18nProvider></QueryClientProvider>));
    const text = place.textContent ?? '';
    await act(async () => { root.unmount(); place.remove(); });
    return text;
  };
  const found = [{ path: '/made-up/Lumen Preview x/data', changedAt: 1_000_000 }];
  expect(await shown(found, 'en')).toContain('/made-up/Lumen Preview x/data');
  expect(await shown(found, 'en')).toContain('Nothing there was changed.');
  expect(await shown(found, 'vi')).toContain('Dữ liệu ở đó vẫn giữ nguyên.');
  expect(await shown([], 'en')).toBe('');
});
