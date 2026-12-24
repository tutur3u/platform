import { useNavigate, useSearch } from '@tanstack/react-router';

/** Navigation groups, in display order; every tab belongs to exactly one. */
export const SETTINGS_GROUPS = [
  { id: 'preferences', tabs: ['general', 'appearance'] },
  { id: 'you', tabs: ['profile', 'conversation', 'memory'] },
  { id: 'ai', tabs: ['autopilot', 'models', 'retrieval', 'web', 'skills'] },
  { id: 'workspace', tabs: ['projects', 'datasets', 'data'] },
  { id: 'activity', tabs: ['insights', 'logs'] },
  { id: 'app', tabs: ['guide', 'about'] },
] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]['id'];
export type SettingsTab = (typeof SETTINGS_GROUPS)[number]['tabs'][number];
export const SETTINGS_TABS: readonly SettingsTab[] = SETTINGS_GROUPS.flatMap((group) => group.tabs);

export const settingsGroup = (tab: SettingsTab): SettingsGroup =>
  SETTINGS_GROUPS.find((group) => (group.tabs as readonly SettingsTab[]).includes(tab))?.id ?? 'preferences';

type Place = { tab: SettingsTab; part?: string };
/**
 * Pages that became part of another one, as `page` or `page/part`. Their old addresses open the
 * new page at that part.
 */
const MERGED: Record<string, Place> = {
  usage: { tab: 'insights' }, 'insights/audit': { tab: 'logs', part: 'audit' }, local: { tab: 'models' },
  updates: { tab: 'about', part: 'updates' }, changelog: { tab: 'about', part: 'changes' }, shortcuts: { tab: 'guide', part: 'shortcuts' },
  'guide/about': { tab: 'about' }, 'guide/updates': { tab: 'about', part: 'updates' },
  budget: { tab: 'insights', part: 'budget' }, voice: { tab: 'conversation', part: 'voice' }, dictation: { tab: 'conversation', part: 'dictation' },
  sidebar: { tab: 'general', part: 'sidebar' }, experiments: { tab: 'general', part: 'pages' },
  // Without a part, Studio opened its memories.
  studio: { tab: 'memory' }, 'studio/dreaming': { tab: 'memory', part: 'tidy' },
  'studio/skill': { tab: 'skills' }, 'studio/plugins': { tab: 'skills', part: 'plugins' },
};
const merged = (address: string): Place | undefined => Object.hasOwn(MERGED, address) ? MERGED[address] : undefined;

/** Reads the root route's `settingsTab`. */
export const settingsTab = (value: unknown): SettingsTab | undefined =>
  SETTINGS_TABS.find((tab) => tab === value) ?? (typeof value === 'string' ? merged(value)?.tab : undefined);

/** The part of a settings page to show, such as `audit` in History. The page ignores one it does not have. */
export const settingsPart = (value: unknown) => typeof value === 'string' && /^[a-z]{1,20}$/.test(value) ? value : undefined;

/** Reads a settings address, old or new. */
export function settingsPlace(tab: unknown, part: unknown): { tab?: SettingsTab; part?: string } {
  const name = settingsPart(part);
  return (typeof tab === 'string' ? merged(`${tab}/${name}`) ?? merged(tab) : undefined) ?? { tab: settingsTab(tab), part: name };
}

export function useSettingsNavigation() {
  const navigate = useNavigate();
  const { tab, part } = useSearch({
    strict: false, structuralSharing: true,
    select: (search) => settingsPlace(search.settingsTab, search.settingsPart),
  });
  return {
    tab,
    part,
    open: (next: SettingsTab, nextPart?: string) => void navigate({
      to: '.', search: (search) => ({ ...search, settingsTab: next, settingsPart: nextPart }), replace: Boolean(tab),
    }),
    close: () => void navigate({
      to: '.', search: (search) => ({ ...search, settingsTab: undefined, settingsPart: undefined }), replace: true,
    }),
  };
}
