import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { version } from '../package.json';
import { AboutView } from '../src/ui/components/about-view';
import { DesktopUpdates } from '../src/ui/components/desktop-updates';
import { UpdatesSection } from '../src/ui/components/settings-updates';
import { WhatsNew } from '../src/ui/components/whats-new';
import { I18nProvider } from '../src/ui/i18n';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { appBuild, appChannel, buildName, channelOf, infoText, systemOf } from '../src/ui/lib/app-info';
import { VERSIONS } from '../src/ui/lib/versions';
import { metaQuery } from '../src/ui/queries';
import { updateQuery, type UpdateStatus } from '../src/ui/settings-api';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
afterEach(() => restore());
const commit = '0123456789abcdef0123456789abcdef01234567';

async function render(part: ReactNode, language: 'en' | 'vi' = 'en', seed: (client: QueryClient) => void = () => {}) {
  restore();
  restore = pretendBrowser(language);
  const client = new QueryClient();
  seed(client);
  const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></I18nProvider>);
}
const words = (html: string) => html.replace(/<[^>]+>/g, '\n').replaceAll('&#x27;', "'");
const updates = async (status?: Partial<UpdateStatus>) => words(await render(<UpdatesSection />, 'en', (client) => {
  if (status) client.setQueryData(updateQuery.queryKey, { current: commit, checkedAt: Date.now(), available: null, ...status });
}));

test('an update is offered only when a check found one', async () => {
  const offers = (text: string) => new RegExp(`\n${en['updates.upgrade']}\n`).test(text);
  const found = await updates({ available: 3 });
  expect(found).toContain('3 new changes');
  expect(offers(found)).toBe(true);
  for (const [status, says] of [
    [undefined, 'updates.notChecked'], [{ checkedAt: null, skipped: true }, 'updates.notChecked'], [{ available: 0 }, 'updates.upToDate'],
    [{ error: 'upgrade_timeout' }, 'updates.failed'], [{ error: 'upgrade_checkout' }, 'updates.cannotCheck'],
  ] as const) {
    const text = await updates(status);
    expect(text).toContain(en[says]);
    expect([says, offers(text)]).toEqual([says, false]);
    expect(text.includes(en['updates.upToDate'])).toBe(says === 'updates.upToDate');
  }
});

test('the Mac app offers a restart only once an update is there', async () => {
  const never = () => { throw new Error('not in this test'); };
  const bridge = { onStatus: never, getStatus: never, check: never, automatic: never, install: never } as never;
  for (const phase of ['idle', 'checking', 'downloading', 'current', 'failed', 'ready'] as const) {
    const text = words(await render(<DesktopUpdates bridge={bridge} />, 'en', (client) => client.setQueryData(['desktop-update'], { version, automatic: true, phase, next: null })));
    expect([phase, text.includes(en['desktopUpdate.install'])]).toEqual([phase, phase === 'ready']);
    expect([phase, text.includes(en['desktopUpdate.current'])]).toEqual([phase, phase === 'current']);
    expect([phase, text.includes(en['updates.notChecked'])]).toEqual([phase, phase === 'idle']);
  }
});

test('About names this version, in both languages, and links only outside Lumen over https', async () => {
  for (const [language, messages] of [['en', en], ['vi', vi]] as const) {
    const html = await render(<AboutView />, language, (client) => {
      client.setQueryData(metaQuery.queryKey, { version, dataDir: '/Users/someone/private', features: [], providers: [] } as never);
      client.setQueryData(updateQuery.queryKey, { current: commit, checkedAt: Date.now(), available: 0 });
    });
    const text = words(html);
    for (const shown of [version, appBuild(commit)!, messages[`about.channel.${appChannel()}`], messages['settings.updates'], messages['updates.check'], messages['about.new'].replace('{version}', version), messages['about.copy']]) expect(text).toContain(shown);
    expect(html).not.toContain('someone');
    const links = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!).filter((href) => !href.startsWith('/'));
    expect(links).toHaveLength(4);
    for (const href of links) expect(href).toMatch(/^https:\/\/(tuturuuu\.com|github\.com\/tutur3u\/platform)\//);
    restore();
  }
});

test('the notes of the installed version come first, and nothing is called new when its notes are missing', async () => {
  expect(VERSIONS[0]!.version).toBe(version);
  const [now, before] = [VERSIONS[0]!, VERSIONS[1]!];
  const text = words(await render(<WhatsNew version={before.version} />));
  expect(text.indexOf(before.notes[0]!.en)).toBeLessThan(text.indexOf(en['changes.earlier']));
  expect(text.indexOf(now.notes[0]!.en)).toBeGreaterThan(text.indexOf(en['changes.earlier']));
  expect(words(await render(<WhatsNew version="9.9.9" />))).not.toContain('New in');
});

test('copied version details hold the version, build, channel and system, and nothing else', () => {
  const none = { preview: false, standalone: false };
  const build = { number: 41, commit };
  expect(channelOf(none)).toBe('source');
  expect(channelOf({ ...none, standalone: true })).toBe('release');
  expect(channelOf({ ...none, preview: true })).toBe('preview');
  expect(buildName(build)).toBe('41 (0123456)');
  expect(buildName(null, commit)).toBe('0123456');
  for (const odd of [undefined, '', '/Users/someone/lumen', 'sk-0123456789abcdef']) expect(buildName(null, odd)).toBeUndefined();
  expect(systemOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36')).toBe('macOS');
  expect(systemOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows');
  expect(systemOf('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Linux');
  expect(systemOf('something else')).toBeUndefined();
  expect(infoText([['Version', version], ['Build', undefined], ['Channel', 'Stable'], ['System', 'macOS']])).toBe(`Lumen\nVersion: ${version}\nChannel: Stable\nSystem: macOS`);
});
