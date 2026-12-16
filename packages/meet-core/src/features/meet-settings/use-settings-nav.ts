'use client';

import {
  Activity,
  BarChart3,
  DoorOpen,
  LayoutGrid,
  Lock,
  MessageSquare,
  Mic,
  Palette,
  ScrollText,
  Sparkles,
  UserRound,
} from '@tuturuuu/icons';
import { createAccountSettingsNavGroup } from '@tuturuuu/satellite/account-settings';
import type { SettingsNavGroup } from '@tuturuuu/ui/custom/settings-dialog-shell';
import { useTranslations } from 'next-intl';
import { pageSettings } from './page-settings';
import {
  ACCOUNT_PAGES,
  MEET_SETTINGS_GROUPS,
  type MeetSettingsPageId,
} from './pages';

const ICONS = {
  profile: UserRound,
  appearance: Palette,
  my_mira: Sparkles,
  devices: Mic,
  connection: Activity,
  joining: DoorOpen,
  permissions: Lock,
  activities: LayoutGrid,
  chat: MessageSquare,
  notes: ScrollText,
  room_mira: Sparkles,
  insights: BarChart3,
} satisfies Record<MeetSettingsPageId, typeof Mic>;

/**
 * The same pages in the same order everywhere. Account pages follow Profile
 * for people with an account; everything else shows whatever the role.
 */
export function useSettingsNav(signedIn: boolean): SettingsNavGroup[] {
  const root = useTranslations();
  const t = useTranslations('meet.settings');
  const account = signedIn
    ? createAccountSettingsNavGroup(root as (key: string) => string).items
    : [];
  const keywords = (page: MeetSettingsPageId) =>
    pageSettings(page, 'workspace').flatMap((key) =>
      t.has(`fields.${key}`) ? [t(`fields.${key}` as 'fields.skipLobby')] : []
    );
  return MEET_SETTINGS_GROUPS.map((group) => ({
    label: t(`groups.${group.id}`),
    items: group.pages.flatMap((page) => [
      {
        name: page,
        label: t(`pages.${page}.title`),
        description: t(`pages.${page}.description`),
        icon: ICONS[page],
        keywords: keywords(page),
      },
      ...(page === 'profile'
        ? account.filter(({ name }) => ACCOUNT_PAGES.includes(name))
        : []),
    ]),
  }));
}
