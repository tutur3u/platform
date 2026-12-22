import { describe, expect, test } from 'bun:test';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { foldSearch, matchesSearch } from '../src/ui/lib/settings-search';
import {
  LEGACY_SETTINGS_TABS, legacySettingsTab, parseSettingsSearch, SETTINGS_GROUPS, SETTINGS_TABS, settingsGroup, settingsTab,
} from '../src/ui/settings-navigation';

describe('settings navigation', () => {
  test('every tab sits in exactly one group', () => {
    const grouped = SETTINGS_GROUPS.flatMap((group) => [...group.tabs]);
    expect([...grouped].sort()).toEqual([...SETTINGS_TABS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(settingsGroup('local')).toBe('ai');
    expect(settingsGroup('data')).toBe('workspace');
  });

  test('usage is not a settings page; its old address opens Insights usage', () => {
    expect(settingsTab('usage')).toBeUndefined();
    expect(legacySettingsTab('usage')).toBe('usage');
    expect(parseSettingsSearch('usage')).toBe('usage');
    expect(LEGACY_SETTINGS_TABS.usage).toEqual({ to: '/insights', tab: 'usage' });
  });

  test('unknown and inherited names are dropped', () => {
    expect(parseSettingsSearch('toString')).toBeUndefined();
    expect(parseSettingsSearch('nope')).toBeUndefined();
    expect(parseSettingsSearch(3)).toBeUndefined();
    expect(parseSettingsSearch('general')).toBe('general');
  });

  test('every group, page and search keyword is translated', () => {
    const keys = [
      ...SETTINGS_GROUPS.map((group) => `settings.group.${group.id}`),
      ...SETTINGS_TABS.flatMap((tab) => [`settings.tab.${tab}`, `settings.keywords.${tab}`]),
      'settings.keywords.usage', 'settings.usageInInsights', 'settings.backToApp', 'settings.searchPlaceholder',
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
    expect(matchesSearch('giao dien', vi['settings.tab.general'], vi['settings.keywords.general'])).toBe(true);
    expect(matchesSearch('THEME', en['settings.tab.general'], en['settings.keywords.general'])).toBe(true);
  });

  test('short Vietnamese words do not match inside other words', () => {
    const general = [vi['settings.tab.general'], vi['settings.group.preferences'], vi['settings.keywords.general']];
    expect(matchesSearch('chi phi', ...general)).toBe(false);
    expect(matchesSearch('phim tat', ...general)).toBe(true);
    expect(matchesSearch('giao di', ...general)).toBe(true);
  });

  test('needs every word to match', () => {
    expect(matchesSearch('backup export', en['settings.keywords.data'])).toBe(true);
    expect(matchesSearch('backup theme', en['settings.keywords.data'])).toBe(false);
    expect(matchesSearch('', 'anything')).toBe(true);
  });

  test('usage terms lead to Insights', () => {
    expect(matchesSearch('usage', en['settings.usageInInsights'], en['settings.keywords.usage'])).toBe(true);
    expect(matchesSearch('chi phí', vi['settings.usageInInsights'], vi['settings.keywords.usage'])).toBe(true);
  });
});
