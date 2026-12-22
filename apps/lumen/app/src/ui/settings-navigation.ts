import { useNavigate, useSearch } from '@tanstack/react-router';

export const SETTINGS_TABS = ['general', 'models', 'conversation', 'retrieval', 'voice', 'local', 'budget', 'datasets', 'data', 'updates', 'about'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** Navigation groups, in display order; every tab belongs to exactly one. */
export const SETTINGS_GROUPS = [
  { id: 'preferences', tabs: ['general'] },
  { id: 'ai', tabs: ['models', 'conversation', 'retrieval', 'voice', 'local', 'budget'] },
  { id: 'workspace', tabs: ['datasets', 'data'] },
  { id: 'app', tabs: ['updates', 'about'] },
] as const satisfies readonly { id: string; tabs: readonly SettingsTab[] }[];
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]['id'];

export const settingsGroup = (tab: SettingsTab): SettingsGroup =>
  SETTINGS_GROUPS.find((group) => (group.tabs as readonly SettingsTab[]).includes(tab))?.id ?? 'preferences';

/**
 * Settings addresses that moved out of the dialog. `settingsTab=usage` duplicated Insights'
 * Usage tab; links and bookmarks that carry it open that tab instead.
 */
export const LEGACY_SETTINGS_TABS = { usage: { to: '/insights', tab: 'usage' } } as const;
export type LegacySettingsTab = keyof typeof LEGACY_SETTINGS_TABS;

export const settingsTab = (value: unknown) => SETTINGS_TABS.find((tab) => tab === value);

export const legacySettingsTab = (value: unknown): LegacySettingsTab | undefined =>
  typeof value === 'string' && Object.hasOwn(LEGACY_SETTINGS_TABS, value) ? (value as LegacySettingsTab) : undefined;

/** Parses the root route's `settingsTab`, keeping a legacy value so the route can redirect it. */
export const parseSettingsSearch = (value: unknown): SettingsTab | LegacySettingsTab | undefined =>
  settingsTab(value) ?? legacySettingsTab(value);

export function useSettingsNavigation() {
  const navigate = useNavigate();
  const tab = useSearch({ strict: false, select: (search) => settingsTab(search.settingsTab) });
  return {
    tab,
    open: (next: SettingsTab) => void navigate({
      to: '.', search: (search) => ({ ...search, settingsTab: next }), replace: Boolean(tab),
    }),
    close: () => void navigate({
      to: '.', search: (search) => ({ ...search, settingsTab: undefined }), replace: true,
    }),
  };
}
