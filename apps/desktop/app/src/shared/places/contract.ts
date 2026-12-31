/**
 * Version 1 of the one interface for every own page, whether its place is this
 * Mac or a workspace. Only additions from here on.
 *
 * A page never sees an address, a method, a sign-in or a person. What comes
 * from a workspace was written by other people: a page shows it as text, never
 * as HTML, loads nothing from it, and opens a link only the way it always does.
 */
export const PLACES_VERSION = 1;

export type Value = string | number | boolean | null;
export type Fields = Record<string, Value>;

/** Where the page works. The app makes `word`. A page only hands it back. */
export type Place = {
  word: string;
  is: 'mac' | 'workspace';
  name: string;
  /**
   * The person's own one, as the website says. By its code nobody else can be a
   * member; whether the live database has that rule isn't checked yet. Single
   * boards in it can be shared all the same, by name or with a link.
   */
  isPersonal?: true;
};

export type Act = 'add' | 'change' | 'remove' | 'bringBack';

/** Why something can't be changed here. The page has a sentence for each. */
export type Why =
  /** Its text has a form that this app would lose. */
  | 'formatted'
  /** It holds parts that this app doesn't know. */
  | 'unknown-parts'
  /** Somebody has locked it. */
  | 'locked'
  /** This person may not see the value, so it is no zero and no empty one. */
  | 'hidden'
  | 'no-right'
  /** It belongs to another app or service, such as Google Calendar. */
  | 'elsewhere'
  /** Somebody has it open now. */
  | 'in-use'
  | 'not-yet';

/** An entry as every page gets it, from every place. */
export type Row = {
  id: string;
  kind: string;
  fields: Fields;
  /** What the person saw. It goes back with a change as it is. */
  seen: string;
  /** What this one entry can't do, although its kind can. */
  cannot: Partial<Record<Exclude<Act, 'add'>, Why>>;
  /** Fields of it that can't be changed here. */
  locked: Record<string, Why>;
  inTrash: boolean;
};

export type Closed =
  | 'offline'
  | 'sign-in'
  | 'no-access'
  /** The website said no in words that are not ours. One click, one try. */
  | 'stopped'
  | 'failed'
  | 'damaged'
  | 'too-new';

/** What the place can do now. */
export type State =
  /** By kind. What isn't named here can't be done in this place. */
  | { is: 'ready'; may: Record<string, Act[]> }
  /** `not-yet`: nothing is saved there from this app yet. */
  | { is: 'read-only'; why: 'not-yet' | 'no-right' }
  /** What a page already shows may stay, but nothing new can be read. */
  | { is: 'closed'; why: Closed };

/** The answer to a question. Not being able to read is never an empty list. */
export type Read<T> =
  | { is: 'here'; value: T }
  | { is: 'gone' }
  | { is: 'closed'; why: Closed };
export type Page = { rows: Row[]; next: string | null };

export type Change =
  | { do: 'add'; kind: string; fields: Fields }
  /** Only the fields that the person has changed. */
  | { do: 'change'; kind: string; id: string; fields: Fields; seen: string }
  | { do: 'remove'; kind: string; id: string; seen: string }
  | { do: 'bringBack'; kind: string; id: string };

export type NotSaved =
  | Exclude<Closed, 'damaged' | 'too-new'>
  | 'no-right'
  | 'gone'
  | 'not-valid'
  | 'taken'
  | 'full'
  /** The change before this one has no clear answer yet. */
  | 'busy';

/** The answer to a change. Only `saved` means that it is saved. */
export type Saved =
  /** Null: it is saved, but could not be read again just now. */
  | { is: 'saved'; row: Row | null }
  /** Somebody else was first, and nothing was written. Null: it is gone. */
  | { is: 'changed'; now: Row | null }
  /**
   * The answer got lost, and to read it again did not settle it. The app never
   * sends it again by itself and keeps no copy. The page keeps the words of the
   * person in their field, says so, and lets them decide.
   */
  | { is: 'unknown'; now: Row | null }
  /** Nothing was saved. The page keeps the words. */
  | { is: 'not-saved'; why: NotSaved; field?: string };

/** For display while the page asks for a fresh answer. Never used for edits. */
export type Previous =
  | { list: string; given: Fields }
  | { kind: string; id: string };
export type Snapshot = { at: number; value: Page | Row };

/** What a page works with. This Mac and a workspace both give exactly this. */
export type Source = {
  readonly place: Place;
  before?(question: Previous): Promise<Snapshot | null>;
  state(): Promise<State>;
  /** A list that the app names, such as "events" from one day to another. */
  list(name: string, given?: Fields): Promise<Read<Page>>;
  read(kind: string, id: string): Promise<Read<Row>>;
  /** One at a time: a second one waits for the answer to the first one. */
  save(change: Change): Promise<Saved>;
  /** After `stopped`. Only for a click of the person. */
  tryAgain(): Promise<void>;
  /** Something may be new, so the page asks again. Gives back how to end it. */
  onNews(run: () => void): () => void;
};

/** What a page may ask of the main process, for its own app alone. */
export const PLACE_ASKS = [
  /** `here`: the place that the window has chosen, also if it is this Mac. */
  ...(['here', 'places'] as const),
  ...(['state', 'before', 'list', 'read', 'save'] as const),
  ...(['tryAgain', 'after'] as const),
  /** Opens this app on the website, in the same workspace. After a click. */
  'website',
] as const;
export type PlaceAsk = (typeof PLACE_ASKS)[number];
export const placeCall = (app: string, ask: PlaceAsk): string =>
  `at.${app}.${ask}`;
