import {
  Archive,
  Bell,
  CircleArrowUp,
  CreditCard,
  Database,
  FlaskConical,
  Folder,
  Gift,
  HardDrive,
  History,
  Info,
  Keyboard,
  KeyRound,
  Mic,
  Palette,
  Plug,
  Puzzle,
  RefreshCw,
  Scale,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Table,
  User,
  Users,
} from '@tuturuuu/icons/lucide';
import type { ComponentType } from 'react';
import type { AppId } from '../../../../../src/shared/apps/list';
import { LABS_HERE } from '../../../../../src/shared/labs';
import { TEAM_HERE } from '../../../../../src/shared/team/screens';
import type { SettingIcon } from '../../components/setting-parts';
import type { MessageKey } from '../../i18n/en';
import { matchesSearch } from '../../lib/settings-search';

/** `part` is what stands behind the page in the address: `/settings/models/servers`. */
export type SettingsPart = ComponentType<{ part?: string }>;

/** What only some Macs and some builds have. Their page shows with them. */
export type Has = Readonly<{
  lock: boolean;
  lumen: boolean;
  models?: boolean;
  engine?: boolean;
}>;
export type SettingsNeed = keyof Has;

interface PlaceBase {
  id: string;
  name: MessageKey;
  /** Other words that find it, in this order: English, Vietnamese. */
  words: MessageKey;
  needs?: SettingsNeed;
  /** A page that isn't there yet has none, and nobody sees its name. */
  page?: () => Promise<{ default: SettingsPart }>;
}
export type SettingsPlace = PlaceBase &
  (
    | {
        group: 'tuturuuu' | 'activity' | 'account' | 'ai' | 'lumen';
        icon: SettingIcon;
      }
    | { group: 'apps'; app: AppId }
  );

export const SETTINGS_GROUPS = [
  { id: 'tuturuuu', name: 'place.group.tuturuuu' },
  { id: 'account', name: 'notices.account' },
  { id: 'ai', name: 'place.group.ai' },
  { id: 'apps', name: 'place.group.apps' },
  { id: 'activity', name: 'place.group.activity' },
] as const satisfies readonly {
  id: Exclude<SettingsPlace['group'], 'lumen'>;
  name: MessageKey;
}[];

/**
 * Every page of Settings, in its order. Each setting stands on exactly one. To
 * add a page, give its line a `page`. An app has one line under `apps`.
 */
export const SETTINGS: readonly SettingsPlace[] = [
  {
    ...{ id: 'general', name: 'place.general', words: 'place.words.general' },
    ...{ group: 'tuturuuu', icon: SlidersHorizontal },
  },
  {
    ...{ id: 'appearance', name: 'place.appearance' },
    ...{ words: 'place.words.appearance', group: 'tuturuuu', icon: Palette },
    page: () => import('./appearance'),
  },
  {
    ...{ id: 'shortcuts', name: 'place.shortcuts' },
    ...{ words: 'place.words.shortcuts', group: 'tuturuuu', icon: Keyboard },
    page: () => import('./shortcuts'),
  },
  {
    ...{ id: 'privacy', name: 'place.privacy', words: 'place.words.privacy' },
    ...{ group: 'tuturuuu', icon: ShieldCheck, needs: 'lock' },
    page: () => import('./lock'),
  },
  {
    ...{ id: 'sync', name: 'place.sync', words: 'place.words.sync' },
    ...{ group: 'tuturuuu', icon: RefreshCw },
    page: () => import('./sync'),
  },
  {
    ...{ id: 'storage', name: 'place.storage', words: 'place.words.storage' },
    ...{ group: 'tuturuuu', icon: HardDrive },
    page: () => import('./storage'),
  },
  {
    id: 'public-profile',
    name: 'profileSettings.publicProfile',
    words: 'place.words.publicProfile',
    group: 'account',
    icon: User,
    page: () => import('./public-profile'),
  },
  {
    id: 'security',
    name: 'profileSettings.security',
    words: 'place.words.security',
    group: 'account',
    icon: Shield,
    page: () => import('./security'),
  },
  {
    id: 'plan',
    name: 'profileSettings.plan',
    words: 'place.words.plan',
    group: 'account',
    icon: CreditCard,
    page: () => import('./plan'),
  },
  {
    id: 'account-security',
    name: 'place.profileSecurity',
    words: 'place.words.profileSecurity',
    group: 'account',
    icon: Users,
    page: () => import('./account-security'),
  },
  {
    ...{ id: 'notifications', name: 'place.notifications' },
    ...{ words: 'place.words.notifications', group: 'account', icon: Bell },
    page: () => import('./notifications'),
  },
  {
    ...{ id: 'models', name: 'place.models', words: 'place.words.models' },
    ...{ group: 'ai', icon: Sparkles, needs: 'models' },
    page: () => import('./models'),
  },
  {
    ...{ id: 'api-keys', name: 'place.apiKeys', words: 'place.words.apiKeys' },
    ...{ group: 'ai', icon: KeyRound, needs: 'models' },
    page: () => import('./api-keys'),
  },
  {
    ...{
      id: 'chat-display',
      name: 'place.chatDisplay',
      words: 'place.words.chatDisplay',
    },
    ...{ group: 'ai', icon: SlidersHorizontal, needs: 'engine' },
    page: () => import('./activity-settings'),
  },
  {
    ...{
      id: 'lumen-memory',
      name: 'settings.tab.memory',
      words: 'place.words.memory',
    },
    ...{ group: 'ai', icon: Database, needs: 'engine' },
    page: () => import('./memory-settings'),
  },
  {
    ...{ id: 'skills', name: 'studio.skill', words: 'place.words.skills' },
    ...{ group: 'ai', icon: Puzzle, needs: 'engine' },
    page: () => import('./skills'),
  },
  {
    ...{
      id: 'projects',
      name: 'place.projects',
      words: 'place.words.projects',
    },
    ...{ group: 'lumen', icon: Folder, needs: 'engine' },
    page: () => import('./projects'),
  },
  {
    ...{
      id: 'datasets',
      name: 'place.datasets',
      words: 'place.words.datasets',
    },
    ...{ group: 'lumen', icon: Table, needs: 'engine' },
    page: () => import('./datasets'),
  },
  {
    ...{ id: 'data', name: 'place.data', words: 'place.words.data' },
    ...{ group: 'lumen', icon: Database, needs: 'engine' },
    page: () => import('./data'),
  },
  {
    ...{ id: 'backups', name: 'place.backups', words: 'place.words.backups' },
    ...{ group: 'lumen', icon: Archive, needs: 'engine' },
    page: () => import('./backups'),
  },
  {
    ...{ id: 'history', name: 'place.history', words: 'place.words.history' },
    ...{ group: 'lumen', icon: History, needs: 'engine' },
    page: () => import('./history'),
  },
  {
    ...{ id: 'profile', name: 'place.profile', words: 'place.words.profile' },
    ...{ group: 'lumen', icon: User, needs: 'engine' },
    page: () => import('./profile'),
  },
  {
    ...{ id: 'voice', name: 'place.voice', words: 'place.words.voice' },
    ...{ group: 'tuturuuu', icon: Mic },
  },
  {
    ...{ id: 'programs', name: 'place.programs' },
    ...{ words: 'place.words.programs', group: 'tuturuuu', icon: Plug },
  },
  {
    ...{ id: 'labs', name: 'place.labs', words: 'place.words.labs' },
    ...{ group: 'tuturuuu', icon: FlaskConical },
    // Without an experiment in this build, nobody sees the page.
    page: LABS_HERE.length || TEAM_HERE ? () => import('./labs') : undefined,
  },
  {
    ...{ id: 'tasks', name: 'place.tasks', words: 'place.words.tasks' },
    ...{ group: 'apps', app: 'tasks' },
    page: () => import('./tasks'),
  },
  {
    ...{ id: 'calendar', name: 'place.calendar' },
    ...{ words: 'place.words.calendar', group: 'apps', app: 'calendar' },
    page: () => import('./calendar'),
  },
  {
    ...{ id: 'contacts', name: 'place.contacts' },
    ...{ words: 'place.words.contacts', group: 'apps', app: 'contacts' },
    page: () => import('./contacts'),
  },
  {
    ...{ id: 'whats-new', name: 'changes.title', words: 'place.words.news' },
    ...{ group: 'activity', icon: Gift },
    page: () => import('./whats-new'),
  },
  {
    ...{ id: 'updates', name: 'place.updates', words: 'place.words.updates' },
    ...{ group: 'activity', icon: CircleArrowUp },
    page: () => import('./updates'),
  },
  {
    id: 'open-source',
    name: 'place.openSource',
    words: 'place.words.openSource',
    group: 'activity',
    icon: Scale,
    page: () => import('./open-source'),
  },
  {
    ...{ id: 'about', name: 'place.about', words: 'place.words.about' },
    ...{ group: 'activity', icon: Info },
    page: () => import('./about'),
  },
];

/** Pages that became part of another one. Their old address opens that part. */
const MOVED: Readonly<Record<string, { id: string; part: string }>> = {
  'lumen-storage': { id: 'storage', part: 'chat' },
};
/** Parts that have a page of their own now, by their old address. */
const MOVED_PARTS: Readonly<Record<string, string>> = {
  'about/licences': 'open-source',
  'about/updates': 'updates',
  'models/models-keys': 'api-keys',
};
export function settingsAddress(
  id?: string,
  part?: string
): { id?: string; part?: string } {
  const own = `${id}/${part}`;
  if (Object.hasOwn(MOVED_PARTS, own))
    return { id: MOVED_PARTS[own], part: undefined };
  return (id && Object.hasOwn(MOVED, id) && MOVED[id]) || { id, part };
}

/** News can link only to pages shipped in this Settings dialog. */
export function linkedSettingsPage(address: string) {
  const match = /^\/settings\/([a-z-]+)(?:\/([a-z-]+))?$/.exec(address);
  if (!match) return undefined;
  const [, page, part] = match;
  if (
    part &&
    !(page === 'about' && (part === 'updates' || part === 'licences')) &&
    !(page === 'appearance' && (part === 'themes' || part === 'icons'))
  )
    return undefined;
  const { id } = settingsAddress(page, part);
  return SETTINGS.find((place) => place.id === id && place.page);
}

export const settingsHere = (has: Has) =>
  SETTINGS.filter(({ page, needs }) => page && (!needs || has[needs]));
/** For a page that has moved or isn't there: the first one that is. */
export const settingsAt = (has: Has, id?: string) => {
  const here = settingsHere(has);
  return here.find((place) => place.id === id) ?? here[0];
};

/**
 * The groups with the pages that fit what was typed. An empty group goes. The
 * pages of Lumen stand together after the other apps.
 */
export const settingsFound = (
  has: Has,
  typed: string,
  t: (key: MessageKey) => string
) =>
  SETTINGS_GROUPS.map(({ id, name }) => ({
    id,
    name,
    places: [id, ...(id === 'apps' ? (['lumen'] as const) : [])].flatMap(
      (group) => {
        const title = t(group === 'lumen' ? 'place.group.lumen' : name);
        return settingsHere(has).filter(
          (place) =>
            place.group === group &&
            (!typed ||
              matchesSearch(typed, t(place.name), title, t(place.words)))
        );
      }
    ),
  })).filter(({ places }) => places.length > 0);
