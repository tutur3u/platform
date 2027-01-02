/**
 * What an app hands to the one sidebar of the window, and what comes back.
 * Only plain data: no elements, HTML, addresses or pictures. The app gives all
 * words in the person's language, and the sidebar draws them as text only.
 * A field that is `undefined` counts as not given.
 */

import type { Icon } from '../../page/icons.ts';
import type { AppId } from '../apps/list.ts';

/**
 * Something to press. `id` is the app's own word for it and always means the
 * same: `archive` and `restore`, never one `toggle`. No two actions of an app
 * that do different things share one, `create` and `message` included.
 */
export interface SideAction {
  id: string;
  text: string;
  /** Drawn in red, last and apart from the others. */
  isDanger?: boolean;
  isOff?: boolean;
  /** The Delete key on a row does this. One in each menu at most. */
  isDelete?: boolean;
}

/** The end of a row: a short text, a mark, or both. */
export interface SideEnd {
  /** Such as `14:05` or `12`. */
  shown?: string;
  /** `new` also makes the row's text heavier. */
  mark?: 'new' | 'busy' | 'pinned' | 'failed';
  /** In whole words, for a screen reader and on hover: "changed at 14:05". */
  said: string;
}

export const SIDE_COLOURS = [
  'blue',
  'green',
  'orange',
  'purple',
  'red',
  'gray',
] as const;
export type SideColour = (typeof SIDE_COLOURS)[number];

export interface SideRow {
  /**
   * The app's own, and different from every other row and group. The same `id`
   * always means the same row, also after a search: the keyboard and the
   * scroll position hang on it. It is never given to another row later, and it
   * holds no title, path or address.
   */
  id: string;
  /** Never empty, as every text here that has to be given. */
  text: string;
  /** A second, quieter line. */
  line?: string;
  icon?: Icon;
  /**
   * A person's first letters, where there is no picture of them. Only for
   * people: everything else is shown with an `icon`, never with text.
   */
  initials?: string;
  /**
   * A dot of this colour, instead of an icon or initials. It is not read out, so
   * the words of the row say all that matters.
   */
  colour?: SideColour;
  end?: SideEnd;
  /** A page below a page, as in Docs. 0 to 5. */
  depth?: number;
  /** Given: it has rows below it. True: the app does not send them. */
  isFolded?: boolean;
  /** A name from `menus`. */
  menu?: string;
}

/** Today, Yesterday, Earlier; a folder; a section in CMS; the archive. */
export interface SideGroup {
  id: string;
  /** Without it the rows stand there without a heading. */
  text?: string;
  /** Given: the heading can be folded. True: the app sends no rows for it. */
  isFolded?: boolean;
  end?: SideEnd;
  menu?: string;
  rows: SideRow[];
}

export interface SideList {
  /** Must be the app in the page's address. */
  app: AppId;
  /** For a screen reader: "Notes". */
  name: string;
  /** "New note". It stays as an icon when the sidebar is folded. */
  create?: SideAction;
  search?: {
    /** "Search notes" */
    label: string;
    /** The `text` of the event `groups` answers. The field may be ahead. */
    answers: string;
    /** A higher number than before empties the field. */
    clears?: number;
  };
  /** Quiet lines stand there instead of rows. */
  isLoading?: boolean;
  /** When there is no row: nothing yet, nothing found, or not read. */
  message?: { text: string; isFault?: boolean; action?: SideAction };
  /** In the order in which they are shown. */
  groups: SideGroup[];
  /** Below the last row: "These are the 2,000 newest notes." */
  hint?: string;
  /** The `id` of the row that is open. */
  selected?: string;
  /** Read out once when it changes: "3 notes found". */
  heard?: string;
  /** By name, so that 2,000 rows do not each carry their own. */
  menus?: Record<string, SideAction[]>;
}

/** What the person did. Every `id` and `action` is one the app sent. */
export type SideEvent =
  | { is: 'open'; id: string }
  /** `create`, or the action of `message`. */
  | { is: 'do'; action: string }
  /** From the menu of a row or group, or with the Delete key. */
  | { is: 'menu'; id: string; action: string }
  | { is: 'fold'; id: string; isFolded: boolean }
  /** After a short pause, through `searchWords`. '' when it is empty again. */
  | { is: 'search'; text: string };

/**
 * `window.tuturuuu.side`. Not there: the app shows its own list. A page that is
 * numbered gives back the `number` of the last ask with `show` and `focus`.
 */
export interface OwnSidebar {
  /** The whole list each time; the newest counts. Null: nothing to show. */
  show(list: SideList | null, number?: number): void;
  onEvent(run: (event: SideEvent, number?: number) => void): () => void;
  /** The list is needed again, such as after unlocking. The preload keeps none. */
  onAsk(run: (number?: number) => void): () => void;
  /** For Command-F in the page, and after a row was deleted there. */
  focus(where: 'search' | 'selected', number?: number): void;
}

/** The main process refuses a list that is over one of these, as a whole. */
export const SIDE_LIMITS = {
  rows: 2_000,
  groups: 200,
  menus: 20,
  actions: 12,
  depth: 5,
  id: 128,
  text: 200,
  message: 300,
  search: 200,
  /** Whole characters, so a letter with its accent is one. */
  initials: 2,
  /** The whole list as JSON in UTF-8. */
  bytes: 2_000_000,
} as const;

/**
 * Not allowed in any text: control characters, line ends, half characters, and
 * those that turn the direction of the text. The hook of the pages replaces
 * them, and the main process refuses a list that still has one.
 */
export const NOT_IN_SIDE_TEXT =
  /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

/**
 * What was typed in the search field, as it goes into the event and comes back
 * in `answers`. The sidebar compares these words, not the ones in the field.
 */
export const searchWords = (typed: string) =>
  typed
    .slice(0, SIDE_LIMITS.search)
    .replace(new RegExp(NOT_IN_SIDE_TEXT.source, 'gu'), ' ');
