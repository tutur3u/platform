import {
  sanitizeSettingsTabId,
  SHARED_SETTINGS_TAB_IDS,
} from '@tuturuuu/ui/hooks/settings-dialog-url';
import { MEETING_APP } from '../../runtime';

const GROUPS = [
  { id: 'you', pages: ['profile', 'appearance', 'my_mira'] },
  { id: 'devices', pages: ['devices', 'connection'] },
  {
    id: 'meeting',
    pages: [
      'joining',
      'permissions',
      'activities',
      'chat',
      'notes',
      'room_mira',
      'insights',
    ],
  },
] as const;

export type MeetSettingsPageId = (typeof GROUPS)[number]['pages'][number];

/**
 * Every settings page, in the order each entry point shows them. Parley has
 * no meeting report, so it has no Insights page.
 */
export const MEET_SETTINGS_GROUPS = GROUPS.map(({ id, pages }) => ({
  id,
  pages: (pages as readonly MeetSettingsPageId[]).filter(
    (page) => page !== 'insights' || MEETING_APP === 'meet'
  ),
}));

/** What a change applies to: one meeting, or every new one in a workspace. */
export type MeetSettingsScope = 'meeting' | 'workspace';

/**
 * Where settings were opened. `meeting` is a meeting's details page; the last
 * three are its room page.
 */
export type MeetSettingsPlace =
  | 'workspace'
  | 'meeting'
  | 'waiting'
  | 'call'
  | 'ended';

/** Pages whose settings apply to the chosen scope. */
export const SCOPED_PAGES: readonly MeetSettingsPageId[] = [
  'joining',
  'permissions',
  'activities',
  'chat',
  'notes',
  'room_mira',
];

/** The account pages that follow Profile for someone signed in. */
export const ACCOUNT_PAGES: readonly string[] = [
  SHARED_SETTINGS_TAB_IDS.publicProfile,
  SHARED_SETTINGS_TAB_IDS.accounts,
  SHARED_SETTINGS_TAB_IDS.security,
  SHARED_SETTINGS_TAB_IDS.sessions,
  SHARED_SETTINGS_TAB_IDS.accountIntegrations,
];

/** The tab that opens the workspace's defaults for new meetings. */
export const MEET_DEFAULTS_SETTINGS_TAB = 'meet_defaults';

const PAGE_IDS: readonly string[] = MEET_SETTINGS_GROUPS.flatMap(
  (group) => group.pages
);

const isRoomPlace = (place: MeetSettingsPlace) =>
  place === 'waiting' || place === 'call' || place === 'ended';

/** Tab ids that bookmarks and links still carry, and the page they open. */
function aliasedPage(
  tab: string,
  place: MeetSettingsPlace
): MeetSettingsPageId | undefined {
  switch (tab) {
    case 'mira':
      // In a room the link means the room's Mira; elsewhere, the person's own.
      return isRoomPlace(place) ? 'room_mira' : 'my_mira';
    case 'media':
      return 'devices';
    case 'public':
    case MEET_DEFAULTS_SETTINGS_TAB:
      return 'joining';
    case 'sidebar':
      return 'appearance';
    default:
      return undefined;
  }
}

function defaultPage({ place, manager, host }: Opening): MeetSettingsPageId {
  if (place === 'workspace') return manager ? 'joining' : 'profile';
  if (place === 'meeting') return 'joining';
  if (place === 'ended') return host ? 'notes' : 'chat';
  return 'devices';
}

type Opening = {
  place: MeetSettingsPlace;
  /** Manages the workspace's settings. */
  manager: boolean;
  host: boolean;
  signedIn: boolean;
};

/**
 * The page and scope a `settingsTab` value opens. An unknown tab opens the
 * default page of the place it was opened from.
 */
export function resolveMeetSettingsTab(
  requested: string | null | undefined,
  opening: Opening
): { tab: string; scope: MeetSettingsScope } {
  const tab = sanitizeSettingsTabId(requested);
  const known =
    tab !== null &&
    (PAGE_IDS.includes(tab) ||
      tab === SHARED_SETTINGS_TAB_IDS.onboardingGuide ||
      (opening.signedIn && ACCOUNT_PAGES.includes(tab)));
  return {
    tab: known
      ? tab
      : ((tab && aliasedPage(tab, opening.place)) ?? defaultPage(opening)),
    scope:
      opening.place === 'workspace' || tab === MEET_DEFAULTS_SETTINGS_TAB
        ? 'workspace'
        : 'meeting',
  };
}
