import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { ARTICLES, type ArticleLink } from '../src/guide/articles';
import { SCENARIOS, TOUR_STEPS } from '../src/guide/scenario-catalog';
import { names, parts, plain, type Words } from '../src/guide/text';
import { en, type MessageKey } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { MODEL_SOURCES, MODEL_TOOLS } from '../src/ui/lib/model-sources';
import { SETTINGS_TABS, settingsPart, settingsPlace, type SettingsTab } from '../src/ui/settings-navigation';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sources = (folder: string): string[] => readdirSync(new URL(folder, import.meta.url), { withFileTypes: true, recursive: true })
  .filter((file) => file.isFile() && file.name.endsWith('.tsx')).map((file) => readFileSync(`${file.parentPath}/${file.name}`, 'utf8'));
const ui = sources('../src/ui').join('\n');
// The router needs a browser, so its addresses are read from its source.
const router = read('../src/ui/router.tsx');

/** The parts a settings page can be opened at: sections with that id, tabs of the page, articles, and in Models its own pages and the jobs to choose a model for. */
const PARTS: Partial<Record<SettingsTab, string[]>> = {
  insights: ['storage', 'health', 'usage'], logs: ['audit'], memory: ['waiting', 'chats', 'tidy'], guide: ARTICLES.map(({ id }) => id),
  models: [...MODEL_SOURCES, ...MODEL_TOOLS].map(({ part }): string => part).concat('generate', 'ask'),
};
const opens = (tab: string, part?: string) => {
  expect(SETTINGS_TABS as readonly string[]).toContain(tab);
  if (!part) return;
  expect(settingsPart(part)).toBe(part);
  if (!PARTS[tab as SettingsTab]?.includes(part)) expect(ui).toContain(`id="${part}"`);
};
const text = (article: (typeof ARTICLES)[number]): Words[] => [article.title, article.lead, ...article.steps ?? [], ...article.points ?? []];

test('every link of the guide opens a page that exists', () => {
  const check = (link: ArticleLink) => {
    if ('article' in link) return expect(ARTICLES.map(({ id }) => id)).toContain(link.article);
    for (const words of [en, vi]) expect(words[link.label]).toBeTruthy();
    if ('to' in link) expect(router).toContain(`path: '${link.to}'`);
    if ('settings' in link) opens(link.settings, link.part);
  };
  for (const article of ARTICLES) {
    expect(article.links.length).toBeGreaterThan(0);
    article.links.forEach(check);
    if (article.doc) for (const language of ['en', 'vi']) expect(existsSync(new URL(`../docs/wiki/${language}/${article.doc}.mdx`, import.meta.url))).toBe(true);
  }
});

test('each article has its own address in Settings', () => {
  const ids = ARTICLES.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) {
    expect(settingsPlace('guide', id)).toEqual({ tab: 'guide', part: id });
    expect(['about', 'shortcuts', 'updates']).not.toContain(id);
  }
});

test('buttons and pages named in the guide are the ones in the app', () => {
  for (const article of ARTICLES) for (const words of text(article)) {
    const used = names(words.en);
    // Both languages name the same things, so neither text falls behind the other.
    expect(names(words.vi).map(({ name }) => name).sort()).toEqual(used.map(({ name }) => name).sort());
    for (const { page, name } of used) {
      if (page) { opens(name); continue; }
      for (const messages of [en, vi]) {
        expect(messages[name as MessageKey]).toBeString();
        expect(messages[name as MessageKey]).not.toMatch(/\{\w+\}/);
      }
    }
    for (const [language, messages] of [['en', en], ['vi', vi]] as const) expect(plain(words[language], (key) => messages[key])).not.toMatch(/[{}]/);
  }
});

test('a name from the app is shown as it is written there', () => {
  const shown = parts('Open {nav.graph}, then {page:models}.', (key) => vi[key]);
  expect(shown).toEqual([
    { text: 'Open ', name: false }, { text: 'Đồ thị', name: true }, { text: ', then ', name: false }, { text: 'Cài đặt → Mô hình', name: true }, { text: '.', name: false },
  ]);
});

test('the tour points at things that are on their pages', () => {
  for (const step of TOUR_STEPS) {
    expect(ui).toContain(`id="guide-${step}"`);
    for (const messages of [en, vi]) expect(messages[`guide.step.${step}`]).toBeTruthy();
  }
  for (const { tour } of SCENARIOS) for (const step of tour) expect(TOUR_STEPS as readonly string[]).toContain(step);
});

test('addresses of settings pages that moved still open them', () => {
  const old: [string, string | undefined, SettingsTab, string?][] = [
    ['usage', undefined, 'insights'], ['insights', 'audit', 'logs', 'audit'], ['local', undefined, 'models'], ['guide', 'about', 'about'],
    ['updates', undefined, 'about', 'updates'], ['guide', 'updates', 'about', 'updates'], ['changelog', undefined, 'about', 'changes'], ['shortcuts', undefined, 'guide', 'shortcuts'], ['budget', undefined, 'insights', 'budget'],
    ['voice', undefined, 'conversation', 'voice'], ['sidebar', undefined, 'general', 'sidebar'], ['experiments', undefined, 'general', 'pages'],
    ['studio', undefined, 'memory'], ['studio', 'dreaming', 'memory', 'tidy'], ['studio', 'skill', 'skills'], ['studio', 'plugins', 'skills', 'plugins'],
  ];
  for (const [tab, part, page, place] of old) {
    const found = settingsPlace(tab, part);
    expect(found.tab).toBe(page);
    expect(found.part).toBe(place);
    opens(page, place);
  }
  // Settings opened from the code by name, such as settings.open('models').
  for (const [, tab, part] of ui.matchAll(/\bsettings\.open\('([a-z]+)'(?:, '([a-z]+)')?\)/g)) opens(tab!, part);
  for (const [, tab] of ui.matchAll(/\bsettingsTab: '([a-z]+)'/g)) opens(tab!);
});
