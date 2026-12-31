/** `unsure`: a program on this Mac that may let another computer do the work. */
export type Place = 'device' | 'unsure' | 'network' | 'cloud';

/** A conversation in the list. */
export interface Chat {
  id: string;
  title: string;
  pinned: boolean;
  archived?: boolean;
  provider: string | null;
  model: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Source {
  id: string;
  title: string;
  collectionId: string;
}

/** A page of the web that an answer used. Without an address it can't be opened. */
export interface WebPage {
  number: number;
  title: string;
  site: string;
  address?: string;
}

export interface Turn {
  stages?: import('../../../../../src/shared/lumen-activity').Stage[];
  id: string;
  question: string;
  answer: string;
  sources: Source[];
  /** Files that went with the question, by the names they have now. */
  files?: { id: string; title: string }[];
  /** Only when pages of the web could have led this answer. Then no other address in it can be pressed. */
  web?: WebPage[];
  provider: string;
  model: string;
  createdAt: number;
  /** Lumen kept something of the question, and it can be undone. */
  hasLearningReceipt?: boolean;
  /** Messages that this one took the place of. What was kept of them can still be undone. */
  priorReceipts?: { id: string }[];
}

export interface OpenChat {
  thread: Chat;
  turns: Turn[];
  /** Stands for what the person saw. It goes back with the question, so that none is asked of a chat that changed. */
  seen: string;
}

export interface Model {
  provider: string;
  label: string;
  model: string;
  name?: string;
  place: Place;
  first?: boolean;
}
export type Chosen = Pick<Model, 'provider' | 'model' | 'place'>;
export interface Models {
  models: Model[];
  more: { provider: string; label: string; need: 'key' | 'setup' | 'wait' }[];
  usual: Chosen | null;
  search: Search;
}

/** Where records that fit a question are looked for. `unknown`: it may use the internet. */
export interface Search {
  place: Place | 'unknown';
  who?: string;
}

export type RunState = 'waiting' | 'writing' | 'failed' | 'done';
export interface Running {
  chat: string;
  run: string;
  state: RunState;
  /** Only for an answer that the app itself writes, while its question isn't in the chat. */
  question?: string;
  replace?: string;
}

/** An answer so far. `change` is the number of its last change. */
export interface SoFar {
  stages?: Turn['stages'];
  change: number;
  state: RunState;
  text: string;
  code?: string;
  /** The model has the question and began. */
  read?: true;
}
