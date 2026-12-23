import { describe, expect, test } from 'bun:test';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { LLM_PROVIDERS } from '../src/llm/providers';
import { MODEL_SOURCES, modelSource, sourcePart } from '../src/ui/lib/model-sources';
import { foldSearch, matchesSearch } from '../src/ui/lib/settings-search';
import { SETTINGS_GROUPS, SETTINGS_TABS, settingsGroup, settingsPart, settingsPlace, settingsTab } from '../src/ui/settings-navigation';

describe('settings navigation', () => {
  test('every tab sits in exactly one group', () => {
    const grouped = SETTINGS_GROUPS.flatMap((group) => [...group.tabs]);
    expect([...grouped].sort()).toEqual([...SETTINGS_TABS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(settingsGroup('models')).toBe('ai');
    expect(settingsGroup('data')).toBe('workspace');
  });

  test('the old usage address opens Insights', () => {
    expect(settingsTab('usage')).toBe('insights');
    expect(settingsTab('local')).toBe('models');
    expect(settingsPlace('about', undefined)).toEqual({ tab: 'about', part: undefined });
    expect(settingsPlace('guide', 'about')).toEqual({ tab: 'about' });
    for (const old of [['updates'], ['guide', 'updates']]) expect(settingsPlace(old[0], old[1])).toEqual({ tab: 'about', part: 'updates' });
    expect(settingsPlace('changelog', undefined)).toEqual({ tab: 'about', part: 'changes' });
    for (const old of [['shortcuts'], ['guide', 'shortcuts']]) expect(settingsPlace(old[0], old[1])).toEqual({ tab: 'guide', part: 'shortcuts' });
    expect(settingsTab('constructor')).toBeUndefined();
  });

  test('every old Studio address opens the page that has it now', () => {
    expect(settingsTab('studio')).toBe('memory');
    expect(settingsPlace('studio', undefined)).toEqual({ tab: 'memory' });
    expect(settingsPlace('studio', 'memory')).toEqual({ tab: 'memory' });
    expect(settingsPlace('studio', 'dreaming')).toEqual({ tab: 'memory', part: 'tidy' });
    expect(settingsPlace('studio', 'skill')).toEqual({ tab: 'skills' });
    expect(settingsPlace('studio', 'plugins')).toEqual({ tab: 'skills', part: 'plugins' });
    expect(settingsPlace('studio', 'constructor')).toEqual({ tab: 'memory' });
    expect(settingsPlace('insights', 'audit')).toEqual({ tab: 'logs', part: 'audit' });
    expect(settingsPlace('insights', 'storage')).toEqual({ tab: 'insights', part: 'storage' });
    expect(settingsPlace('logs', undefined)).toEqual({ tab: 'logs', part: undefined });
  });

  test('Sidebar and Experiments open their part of General', () => {
    expect(settingsPlace('sidebar', undefined)).toEqual({ tab: 'general', part: 'sidebar' });
    expect(settingsPlace('experiments', undefined)).toEqual({ tab: 'general', part: 'pages' });
    for (const words of [en, vi]) {
      const found = (query: string) => SETTINGS_TABS.filter((tab) => matchesSearch(query, words[`settings.tab.${tab}`], words[`settings.keywords.${tab}`]));
      expect(found('beta')).toEqual(['general']);
      expect(found(words['sidebar.set.mode'])).toContain('general');
    }
  });

  test('Budget opens in Usage and Voice opens in Chat', () => {
    expect(settingsPlace('budget', undefined)).toEqual({ tab: 'insights', part: 'budget' });
    expect(settingsPlace('voice', undefined)).toEqual({ tab: 'conversation', part: 'voice' });
    expect(settingsPlace('dictation', undefined)).toEqual({ tab: 'conversation', part: 'dictation' });
    const found = (words: typeof en | typeof vi, query: string) => SETTINGS_TABS.filter((tab) => matchesSearch(query, words[`settings.tab.${tab}`], words[`settings.keywords.${tab}`]));
    for (const query of ['budget', 'currency', 'limit']) expect(found(en, query)).toContain('insights');
    for (const query of ['ngân sách', 'tiền tệ', 'giới hạn']) expect(found(vi, query)).toContain('insights');
    for (const [words, query] of [[en, 'voice'], [en, 'microphone'], [vi, 'giọng nói'], [en, 'dictation'], [vi, 'đọc để nhập']] as const) expect(found(words, query)).toEqual(['conversation']);
    expect(found(en, 'embeddings')).toContain('models');
  });

  test('each source of models has its own address and is found by its name', () => {
    expect(MODEL_SOURCES.map((source): string => source.id).sort()).toEqual([...LLM_PROVIDERS.map((provider) => provider.id), 'lmstudio', 'ollama'].sort());
    for (const provider of LLM_PROVIDERS) expect(MODEL_SOURCES.find((source) => source.id === provider.id)?.label as string).toBe(provider.label);
    for (const source of MODEL_SOURCES) {
      expect(settingsPlace('models', source.part)).toEqual({ tab: 'models', part: source.part });
      expect(modelSource(sourcePart(source.id))).toBe(source);
    }
    for (const part of [undefined, 'defaults', 'constructor']) expect(modelSource(part)).toBeUndefined();
    const found = (query: string) => MODEL_SOURCES.filter((source) => matchesSearch(query, source.label, source.words)).map((source) => source.part);
    expect(found('ollama')).toEqual(['ollama']);
    expect(found('lm studio')).toEqual(['lmstudio']);
    expect(found('claude')).toEqual(['anthropic']);
    expect(found('gemini')).toEqual(['google']);
  });

  test('unknown and inherited names are dropped', () => {
    for (const value of ['toString', 'nope', 3, undefined]) expect(settingsTab(value)).toBeUndefined();
    expect(settingsTab('general')).toBe('general');
    for (const value of ['Audit', 'a b', '', 'x'.repeat(21), 4]) expect(settingsPart(value)).toBeUndefined();
    expect(settingsPart('audit')).toBe('audit');
  });

  test('every group, page and search keyword is translated', () => {
    const keys = [
      ...SETTINGS_GROUPS.map((group) => `settings.group.${group.id}`),
      ...SETTINGS_TABS.flatMap((tab) => [`settings.tab.${tab}`, `settings.keywords.${tab}`]),
      'settings.backToApp', 'settings.searchPlaceholder',
    ];
    for (const key of keys) {
      expect(en[key as keyof typeof en]).toBeTruthy();
      expect(vi[key as keyof typeof vi]).toBeTruthy();
    }
  });
});

describe('settings search', () => {
  test('ignores case and Vietnamese accents', () => {
    expect(foldSearch('  Cài Đặt ')).toBe('cai dat');
    expect(matchesSearch('giao dien', vi['settings.tab.appearance'], vi['settings.keywords.appearance'])).toBe(true);
    expect(matchesSearch('THEME', en['settings.tab.appearance'], en['settings.keywords.appearance'])).toBe(true);
  });

  test('short Vietnamese words do not match inside other words', () => {
    const general = [vi['settings.tab.general'], vi['settings.group.preferences'], vi['settings.keywords.general']];
    expect(matchesSearch('chi phi', ...general)).toBe(false);
    expect(matchesSearch('phim tat', ...general)).toBe(false);
    expect(matchesSearch('ngon ng', ...general)).toBe(true);
  });

  test('needs every word to match', () => {
    expect(matchesSearch('backup export', en['settings.keywords.data'])).toBe(true);
    expect(matchesSearch('backup theme', en['settings.keywords.data'])).toBe(false);
    expect(matchesSearch('', 'anything')).toBe(true);
  });

  test('usage terms lead to Insights', () => {
    expect(matchesSearch('usage', en['settings.tab.insights'], en['settings.keywords.insights'])).toBe(true);
    expect(matchesSearch('chi phí', vi['settings.tab.insights'], vi['settings.keywords.insights'])).toBe(true);
  });

  test('Studio words lead to Memory and to Skills and plugins', () => {
    for (const words of [en, vi]) {
      const found = (query: string) => SETTINGS_TABS.filter((tab) => matchesSearch(query, words[`settings.tab.${tab}`], words[`settings.keywords.${tab}`]));
      expect(found('studio')).toEqual(['memory', 'skills']);
      for (const query of ['memories', 'dreaming', 'recall']) expect(found(query)).toEqual(['memory']);
      expect(found('plugin')).toEqual(['skills']);
    }
  });

  test('words people try find the page with that setting', () => {
    const found = (words: typeof en | typeof vi, query: string) => SETTINGS_TABS.filter((tab) => matchesSearch(query, words[`settings.tab.${tab}`], words[`settings.keywords.${tab}`]));
    for (const [query, tab] of [['trash', 'projects'], ['recently deleted', 'projects'], ['reduce motion', 'appearance'], ['prompt', 'skills'], ['font', 'appearance'], ['changelog', 'about'], ['shortcuts', 'guide'], ['help', 'guide'], ['updates', 'about'], ['version', 'about'], ['about', 'about'], ['audit', 'logs'], ['logs', 'logs'], ['telemetry', 'data'], ['retention', 'data'], ['free up space', 'data']] as const) {
      expect(found(en, query)).toContain(tab);
    }
    for (const [query, tab] of [['thùng rác', 'projects'], ['giảm chuyển động', 'appearance'], ['câu lệnh', 'skills'], ['phông chữ', 'appearance'], ['nhật ký thay đổi', 'about'], ['phím tắt', 'guide'], ['trợ giúp', 'guide'], ['cập nhật', 'about'], ['phiên bản', 'about'], ['nhật ký', 'logs'], ['kiểm tra', 'logs'], ['lưu giữ', 'data'], ['đo lường từ xa', 'data'], ['thùng rác', 'projects']] as const) {
      expect(found(vi, query)).toContain(tab);
    }
  });
});
