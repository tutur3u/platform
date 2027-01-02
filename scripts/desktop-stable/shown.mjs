// What each version shows and how its engine runs, as far as the trials on
// hosted Macs press and read it. The words are those of the app itself, and a
// test compares them with its source.
import { engine as pinned } from './engine.mjs';
import { EARLIER_PAGES } from './settings.mjs';

const NATIVE = {
  isNewer: true,
  /** The field of the private chat. Version 1.0 shows Lumen's own page. */
  field: '^Ask a question$',
  onlyShowsMemories: true,
};
/** Versions 1.1.0 and 1.1.1. */
export const EARLIER = {
  ...NATIVE,
  /** Starts the engine. Go > Chat is the team chat, which needs an account. */
  menu: ['Go', 'Lumen'],
  // The same number once served Lumen's own pages, so the service counts too.
  engine: { version: '0.7.0', service: 1, format: '23' },
  /** The words behind the program of the engine that wrote the note. */
  runs: ' start --port ',
  settings: EARLIER_PAGES,
};
/** Version 1.1.2, and its private successor. */
export const NEWER = {
  ...NATIVE,
  menu: ['Go', 'Mira'],
  /** Its window starts the engine, before anybody opens a page that needs it. */
  startsEngine: true,
  /** Tasks lies over Home, which stays behind it, and macOS reads both. */
  keepsHome: true,
  hasSubtasks: true,
  // This engine names its service and no version.
  engine: { service: 1, format: pinned.lumenFormat },
  runs: ' verified-service',
  /** Without content it is a list that Settings has folded. */
  settings: [
    ['API Keys', '^OpenAI$'],
    ['Models', '^New chats$'],
    ['Memory', '^Use memories in chats$'],
    ['Library', null],
    ['Projects', '^Chat, Records, Graph and Memory show the project'],
    ['Datasets', '^These are the datasets of '],
    ['Data', '^This page is about the data of '],
    ['Backups', '^These are the backups of '],
    ['History', '^This is what changed in '],
    ['Profiles', '^This is your profile in '],
    ['Chat', '^Show thinking and tool details$'],
  ],
};
const SHOWN = { '1.1.0': EARLIER, '1.1.1': EARLIER };

/** What the trials press and read in `from`, a version of `olderFrom`. */
export function shownBy(from) {
  if (from.isNative) return SHOWN[from.version] ?? NEWER;
  return {
    version: from.version,
    field: '^Explorer$',
    onlyShowsMemories: false,
    menu: ['Go', 'Lumen'],
    engine: { version: from.engine },
    runs: ' start --port ',
  };
}
