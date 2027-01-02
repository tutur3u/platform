import {
  isRecordApp,
  type RecordApp,
} from '../../shared/app-records/changes.ts';
import {
  type ApartApp,
  isApart,
  isApartApp,
  type Named,
  needsNewDocument,
  SHARED_APPS,
} from '../../shared/apps/apart.ts';
import { modeOf, PLACE_MODES } from '../../shared/places/modes.ts';
import { PLACE_ASKS, placeCall } from '../../shared/places/contract.ts';
import { STAGE_CALLS, STAGE_CHECK } from '../../shared/mira-stage.ts';
import { TEAM_SCREENS } from '../../shared/team/screens.ts';
import { VISION_CALLS } from '../../shared/vision/calls.ts';
import type { Kind } from './view.ts';

/** Every page draws with the person's colours and text size. It only reads. */
const LOOK = 'look.state';

/** What Settings and Chat both ask about the model that writes down speech. */
const DICTATION_MODELS: readonly string[] = [
  ...['dictation.state', 'dictation.download'],
  ...['dictation.cancel', 'dictation.remove'],
];

/**
 * Everything that Settings reaches, name by name. The apps reach none of it,
 * except how to draw. A new name needs a security review.
 */
export const SETTINGS: readonly string[] = [
  LOOK,
  'lumenSettings.projects',
  'lumenSettings.datasets',
  'lumenSettings.data',
  'lumenSettings.history',
  'lumenSettings.profile',
  // The question before a project is deleted stands over the window.
  ...['projects.create', 'projects.rename', 'projects.open'],
  ...['projects.delete', 'projects.restore'],
  'lumenData.export',
  'lumenData.exportAll',
  'lumenData.backup',
  'lumenData.addFiles',
  'memoryPreferences.learning',
  'memoryPreferences.use',
  'skills.list',
  'skills.set',
  'settings.chatDisplay',
  'settings.expandActivity',
  ...['look.icons', 'look.mode', 'look.theme', 'look.textSize', 'look.icon'],
  ...[
    'look.edit',
    'look.cursor',
    'look.calm',
    'look.language',
    'look.badge',
    'look.appRows',
    'look.save',
    'look.remove',
    'look.import',
    'look.export',
  ],
  'settings.profile',
  'settings.publicProfile',
  ...['settings.factors', 'settings.sessions'],
  ...['settings.plan', 'settings.credits'],
  'settings.startEngine',
  ...['settings.facts', 'settings.close', 'settings.go', 'settings.check'],
  ...['settings.fold', 'settings.keep', 'settings.offline'],
  ...['settings.updateAuto', 'settings.updateWhen', 'settings.install'],
  ...['settings.channel', 'settings.export'],
  ...['settings.retry', 'settings.accept'],
  ...['choices.state', 'choices.load', 'choices.set', 'choices.setHere'],
  ...['appLock', 'changeAppLock', 'lockNow'],
  ...['notices.state', 'notices.load', 'notices.set'],
  ...['val.keyState', 'val.verify', 'val.enroll', 'val.remove', 'val.list'],
  ...['val.use', 'val.rename'],
  ...['val.switch', 'val.accept', 'val.withdraw', 'val.retry'],
  ...['labs.state', 'labs.set', 'labs.team', 'labs.setTeam'],
  STAGE_CHECK,
  // A key is typed in a window of the app itself, and no answer holds one.
  ...['models.local', 'models.state', 'models.turnOn', 'models.choose'],
  ...['keys.add', 'keys.replace', 'keys.use', 'keys.rename', 'keys.remove'],
  // Sends a saved key to its own service, and only after a click.
  'keys.check',
  // Models on this Mac. They name a service and a model, and never a place.
  ...['localModels.state', 'localModels.jobs', 'localModels.load'],
  ...['localModels.unload', 'localModels.download', 'localModels.pause'],
  ...['localModels.forget', 'localModels.delete', 'localModels.start'],
  ...['localModels.openService', 'localModels.assign'],
  'localModels.background',
  // The model that writes down speech. Only Chat may listen.
  ...DICTATION_MODELS,
];

/** The microphone, and the sound that it recorded. Only the page of Chat. */
const DICTATION_IN_CHAT: readonly string[] = [
  ...DICTATION_MODELS,
  ...['dictation.open', 'dictation.write'],
];

/**
 * Everything that the box over the whole app reaches. Its answers hold entries
 * of every app, so no page of an app may reach one of them, and neither may
 * Settings. A new name needs a security review.
 */
export const SEARCH: readonly string[] = [
  LOOK,
  ...['search.here', 'search.open', 'search.close'],
  ...['search.pins', 'search.app'],
];

/**
 * Everything that the Notifications page reaches, name by name. Its document is
 * isolated from every other page, and no other page, Settings or Search may
 * reach these calls. A new name needs a security review.
 */
export const NOTIFICATIONS: readonly string[] = [
  LOOK,
  'notifications.state',
  'notifications.load',
  'notifications.setRead',
  'notifications.markAllRead',
  'notifications.open',
];

/**
 * Everything that Home reaches, besides how to draw. Its answers come from the
 * account or from this Mac, whichever is chosen, and one document never gets
 * those of both. So no page of an app may reach one of them, and neither may Settings
 * or the box. A new name needs a security review.
 */
export const HOME: readonly string[] = [
  ...[
    'home.state',
    'home.refresh',
    'home.again',
    'home.open',
    'home.cards',
    'home.layout',
    'home.customize',
    'home.log',
    'home.tasks',
    'home.events',
    'home.find',
    'home.want',
    'home.add',
    'home.done',
    'home.below',
    'home.finish',
    'home.reopen',
    'home.note',
  ],
];

/**
 * The one call of the Apps page that Notifications has too: the usual sign-in,
 * for no app by name. The window allows it only while nobody is signed in.
 */
const isPlainSignIn = (name: string, value: unknown): boolean =>
  name === 'apps.signIn' &&
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).join() === 'app' &&
  appOf(value) === null;

/** The view that an address belongs to. Settings and the box have their own. */
export function kindAt(url: string): Kind {
  const [, first] = /^[^#]*#\/(settings|search)(?:[/?]|$)/.exec(url) ?? [];
  return first === 'settings' || first === 'search' ? first : 'apps';
}

/**
 * Everything that the page of the team's screens reaches, beside how to draw.
 * Nobody else reaches any of it. A new name needs a security review.
 */
export const TEAM: readonly string[] = [
  'team.menu',
  ...TEAM_SCREENS.map((id) => `team.${id}`),
];
/** Also a name that no list has yet. */
const isTeams = (name: string): boolean => /^team(?:\.|$)/i.test(name);

/** Only for the page Apps. It leads to those screens, and shows none of them. */
const TO_TEAM: readonly string[] = ['apps.team', 'apps.openTeam'];

/**
 * Lumen's data, read and changed. Only the page of Chat reaches it, whichever other
 * page shares its document. A new name needs a security review.
 */
const LIBRARY = /^(?:records|graph|remembered)\./;

/** What the page of one app may ask of this Mac. */
type Own = {
  /** Calls that are about this app only. */
  calls: readonly string[];
  /** Calls for entries of every app. They have to name one of `kinds`. */
  entries: readonly string[];
  kinds: readonly string[];
  /**
   * Kinds of files that it may offer with `saveFile`. Kept apart from `calls` and
   * `kinds`, because those are closed to the other pages, which save files too.
   */
  files?: readonly string[];
};

const ENTRIES = ['read', 'add', 'changeSeen', 'remove', 'bringBack'];
/** Older than `changeSeen`: their pages change an entry without it. */
const PLAIN = ['read', 'add', 'change', 'remove', 'bringBack'];
const office = (list: string, kind: string): Own => ({
  calls: [list],
  entries: [...ENTRIES, 'find'],
  kinds: [kind],
});

/**
 * Everything these pages reach. A document that was loaded for one of them asks
 * for nothing else, whatever address it goes to. A new name or kind needs a
 * security review.
 */
export const APART: Readonly<Record<ApartApp, Own>> = {
  calendar: { calls: ['calendar.display'], entries: [], kinds: [] },
  docs: { ...office('docs', 'doc'), files: ['md'] },
  sheets: office('sheets', 'sheet'),
  slides: office('presentations', 'slides'),
  whiteboards: office('boards', 'board'),
  cms: {
    calls: ['cmsCollections', 'cmsEntries'],
    entries: ENTRIES,
    kinds: ['cms-collection', 'cms-entry'],
  },
  forms: { calls: ['forms'], entries: ENTRIES, kinds: ['form'] },
  notes: { calls: ['notes'], entries: [...PLAIN, 'find'], kinds: ['note'] },
  contacts: {
    calls: ['contacts', 'findContacts'],
    entries: PLAIN,
    kinds: ['contact'],
  },
  // Only the public list of booths. It reaches nothing that is kept on this Mac.
  worlds: { calls: ['worlds.booths'], entries: [], kinds: [] },
  habits: {
    calls: ['habits.read', 'habits.change', 'habits.place'],
    entries: [],
    kinds: [],
  },
  // Its boards have a file of their own, and no other page asks for them.
  vision: { calls: VISION_CALLS, entries: [], kinds: [] },
  track: {
    calls: ['timer.read', 'timer.change', 'apps.onlineTrack'],
    entries: [],
    kinds: [],
  },
  // `change` and not `changeSeen`: two people never write one task here at a time.
  tasks: {
    calls: [
      ...['lists', 'counts', 'tasks', 'done'],
      ...['subtasks', 'openBelow', 'finishAll', 'openAgain', 'hasSubtasks'],
      ...['tasksFor', 'putBelow'],
      ...['taskTrash', 'taskChoices', 'apps.onlineTasks'],
    ],
    entries: ['read', 'add', 'change', 'remove', 'bringBack'],
    kinds: ['task', 'list'],
  },
  lms: { calls: [], entries: [], kinds: [] },
  // It sends a name that somebody typed to the website, so it alone may ask that.
  storefront: { calls: ['apps.openShop'], entries: [], kinds: [] },
};

/**
 * What the page of an app with records of its own may ask. It is about that app
 * alone, so the app belongs into `APART_APPS`.
 */
export function recordCalls(app: RecordApp): Own {
  // A function, so that `APART` above can use it while this file loads.
  const plain = ['state', 'read', 'save'];
  const calls = [...plain, 'emptyTrash', 'deleteAll', 'goBack'];
  return {
    calls: calls.map((ask) => `${app}.${ask}`),
    ...{ entries: [], kinds: [] },
  };
}
/** Also a name that no list has yet. */
const isRecords = (name: string): boolean =>
  isRecordApp(name.split('.', 1)[0]?.toLowerCase());

/** AI models and keys. Also a name that no list has yet. */
const isModels = (name: string): boolean =>
  /^(?:models|keys|localmodels)(?:\.|$)/i.test(name);

const kindOf = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'kind' in value
    ? value.kind
    : undefined;

const appOf = (value: unknown): unknown =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'app' in value
    ? value.app
    : undefined;

/**
 * Entries of a workspace are for the page of that app alone, while its address
 * is open, and only if the app is there for workspaces at all.
 */
export const mayAskPlace = (
  app: Named | null,
  at: Named | null,
  name: string,
  modes = PLACE_MODES
): boolean =>
  at !== null &&
  !needsNewDocument(app, at) &&
  modeOf(at, modes) !== 'off' &&
  PLACE_ASKS.some((ask) => name === placeCall(at, ask));

/**
 * Whether a document in this view, loaded for this app, may ask this. Both
 * rules hold: Settings, the box and the apps reach nothing of each other, and no
 * app that stands alone shares anything with another one.
 */
export function mayAsk(
  view: Kind,
  app: Named | null,
  name: unknown,
  value: unknown,
  /** What its address names now. Apps shares its document with other pages. */
  at: Named | null = app
): boolean {
  if (typeof name !== 'string' || app === null) return false;
  if (/^at(?:\.|$)/i.test(name))
    return view === 'apps' && mayAskPlace(app, at, name);
  if (name.startsWith('val.')) {
    if (view === 'settings' && app === 'settings')
      return SETTINGS.includes(name);
    return (
      view === 'apps' &&
      at === 'chat' &&
      SHARED_APPS.some((one) => one === app) &&
      name === 'val.catalogue'
    );
  }
  if (/^dictation(?:\.|$)/i.test(name))
    return view === 'settings'
      ? app === 'settings' && DICTATION_MODELS.includes(name)
      : view === 'apps' &&
          at === 'chat' &&
          SHARED_APPS.some((one) => one === app) &&
          DICTATION_IN_CHAT.includes(name);
  if (isTeams(name))
    return view === 'apps' && app === 'team' && TEAM.includes(name);
  // Only Settings asks about them, and only by the names in its list.
  if (name.startsWith('lumenSettings.') && view !== 'settings') return false;
  if (name.startsWith('skills.') && view !== 'settings') return false;
  if (/^projects(?:\.|$)/i.test(name) && view !== 'settings') return false;
  if (name.startsWith('lumenData.') && view !== 'settings') return false;
  if (name.startsWith('memoryPreferences.') && view !== 'settings')
    return false;
  if (isModels(name) && view !== 'settings') return false;
  const place = app === 'settings' || app === 'search' ? app : 'apps';
  if (view !== place) return false;
  if (view === 'settings') return SETTINGS.includes(name);
  if (view === 'search') return SEARCH.includes(name);
  if (app === 'notifications')
    return NOTIFICATIONS.includes(name) || isPlainSignIn(name, value);
  if (name === LOOK) return true;
  if (app === 'home') return HOME.includes(name);
  // Before the last lines, which let a name through that is in no list.
  const others = [SETTINGS, SEARCH, HOME, NOTIFICATIONS];
  if (others.some((list) => list.includes(name))) return false;
  if (TO_TEAM.includes(name)) return at === 'apps' && !isApart(app);
  if (name === 'chat.display' || name === 'chat.skills')
    return at === 'chat' && !isApart(app);
  if (/^mirastage(?:\.|$)/i.test(name))
    return (
      at === 'chat' && !isApart(app) && STAGE_CALLS.some((one) => one === name)
    );
  if (LIBRARY.test(name)) return at === 'chat' && !isApart(app);
  const kind = kindOf(value);
  if (isApartApp(app)) {
    const { calls, entries, kinds, files = [] } = APART[app];
    return (
      calls.includes(name) ||
      (entries.includes(name) && kinds.some((one) => one === kind)) ||
      (name === 'saveFile' && files.some((one) => one === kind))
    );
  }
  // An app that is in no list has no page yet, so it reaches nothing.
  if (isApart(app) || isRecords(name)) return false;
  // The other pages keep their list, without what belongs to these.
  return !Object.values(APART).some(
    ({ calls, kinds }) =>
      calls.includes(name) || kinds.some((one) => one === kind)
  );
}
