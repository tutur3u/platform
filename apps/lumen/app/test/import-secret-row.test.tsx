import { expect, test } from 'bun:test';
import type { ImportFile } from '../src/mind/import-report';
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
  expect(show({ left: 'taken' })).toEqual({ says: 'You let Lumen read this file and then took that back. It has no record.', buttons: ['Read anyway'] });
}, 60_000);
