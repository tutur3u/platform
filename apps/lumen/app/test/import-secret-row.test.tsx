import { expect, test } from 'bun:test';
import type { ImportFile, ImportReport } from '../src/mind/import-report';
import { browserPage } from './browser-page';

browserPage();

test('the row of a file with such a name says what became of its text, and offers only what helps', async () => {
  const [{ renderToStaticMarkup }, query, { SecretFile }, { I18nProvider }] = await Promise.all([
    import('react-dom/server'), import('@tanstack/react-query'), import('../src/ui/routes/explorer/import-secret'), import('../src/ui/i18n'),
  ]);
  const show = (more: Partial<ImportFile>) => {
    const file: ImportFile = { path: 'token.txt', state: 'skipped', cut: false, reason: 'mind_secret', record: null, secret: 'closed', ...more };
    const html = renderToStaticMarkup(<I18nProvider><query.QueryClientProvider client={new query.QueryClient()}><SecretFile file={file} name="token.txt" busy={false} onAllow={() => {}} /></query.QueryClientProvider></I18nProvider>);
    return { says: /<p[^>]*>(.*?)<\/p>/.exec(html)?.[1], buttons: [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, words]) => words) };
  };
  const never = 'Lumen did not open this file';
  expect(show({})).toEqual({ says: expect.stringContaining(never), buttons: ['Read anyway'] });
  for (const reason of ['mind_secret', 'mind_deleted']) {
    expect(show({ reason, left: 'history' })).toEqual({ says: 'Lumen read this file before. Its text stays in the history until you delete the record for good.', buttons: [] });
    expect(show({ reason, left: 'erased', secret: 'allowed' })).toEqual({ says: 'Lumen read this file before. Its record was deleted for good, together with its text.', buttons: [] });
  }
  const record = { id: 'r', title: 'Pier', collectionId: 'mind-library' } as unknown as ImportFile['record'];
  expect(show({ path: 'pier.txt', state: 'done', secret: 'allowed', renamed: true, record })).toEqual({ says: 'You let Lumen read this file when its name said it may hold passwords or keys.', buttons: ['Stop reading it'] });
  expect(show({ path: 'pier.txt', state: 'done', secret: 'closed', renamed: true, record }).says).toBe('You took back that Lumen may read this file, so it no longer opens it. Its record is kept.');
  expect(show({ secret: 'allowed', reading: true }).says).toBe('Lumen is reading this file now.');
  expect(show({ left: 'taken' })).toEqual({ says: 'You let Lumen read this file and then took that back. It has no record.', buttons: ['Read anyway'] });
}, 60_000);

test('in the list, trying such a file again asks for that file alone, and one that is being read is not called failed', async () => {
  const [React, { createRoot }, query, { ImportFileList }, { I18nProvider }, { importFilesQuery }] = await Promise.all([
    import('react'), import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/routes/explorer/import-files'), import('../src/ui/i18n'), import('../src/ui/import-api'),
  ]);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const failed = { state: 'failed', cut: false, reason: 'data_file_invalid', record: null } as const;
  const files: ImportFile[] = [
    { ...failed, path: 'plan.md' }, { ...failed, path: 'token.txt', secret: 'allowed' }, { ...failed, path: 'secrets.json', secret: 'closed' },
    { ...failed, path: 'passwords.txt', state: 'skipped', reason: 'mind_secret', secret: 'allowed', reading: true },
  ];
  const report = { source: { id: 'harbour' }, files: { done: 0, skipped: 1, failed: 3, missing: 0, cut: 0, waiting: 0 } } as ImportReport;
  const client = new query.QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(importFilesQuery('harbour', { state: undefined, reason: undefined, folder: undefined, kind: undefined, q: undefined }).queryKey, { pages: [{ files, total: files.length, next: null }], pageParams: [undefined] });
  const asked: string[] = [];
  const place = document.createElement('div');
  document.body.append(place);
  const root = createRoot(place);
  await React.act(async () => root.render(<I18nProvider><query.QueryClientProvider client={client}>
    <ImportFileList report={report} search={{} as never} onChange={() => {}} onRetry={(path) => asked.push(`look again: ${path}`)} onAllow={(path, allowed, again) => asked.push(`only: ${path} ${allowed}${again ? ', if it still may' : ''}`)} onAnyway={(path) => asked.push(`anyway: ${path}`)} busy={false} />
  </query.QueryClientProvider></I18nProvider>));
  const rows = [...place.querySelectorAll('li')];
  const again = rows.map((row) => row.querySelector<HTMLButtonElement>('button[title="Try again"]'));
  expect(again.map(Boolean)).toEqual([true, true, false, false]);
  for (const button of again) if (button) await React.act(async () => button.click());
  expect(asked).toEqual(['look again: plan.md', 'only: token.txt true, if it still may']);
  expect(rows[3]!.textContent).toContain('Lumen is reading this file now.');
  expect(rows[3]!.textContent).not.toMatch(/Could not be read|Left out/);
  await React.act(async () => root.unmount());
  place.remove();
}, 60_000);
