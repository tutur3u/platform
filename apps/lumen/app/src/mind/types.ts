import type { LinkedRecord } from '../db/links';
import type { Erased } from '../data/erase-types';
import type { FinderModel } from '../review/types';
import type { Field } from '../domain/fields';

export const LIBRARY = 'mind-library';
export const LIBRARY_FIELDS: Field[] = [
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'text', label: 'Text', type: 'longtext' },
  { key: 'topics', label: 'Topics', type: 'text' },
  { key: 'source', label: 'Source', type: 'text' },
  { key: 'path', label: 'File', type: 'text' },
  { key: 'modified', label: 'Modified', type: 'date' },
];
export const PROFILES = 'mind-profile';
/** The dataset of the organizations the person belongs to or works with. They are ordinary records. */
export const ORGANIZATIONS = 'mind-organizations';
/** The field that says which other organization one is part of. */
export const PARENT = 'parent';
/** What the person says about themselves and their organizations. A model gets it apart from the records. */
export const SAID: readonly string[] = [PROFILES, ORGANIZATIONS];
export const ME = 'mind-profile-me';
export const ORGANIZATION = 'mind-profile-organization';
export const PROFILE_IDS = { me: ME, organization: ORGANIZATION } as const;
export const CONTACTS = 'default-contacts';
/** The setting that keeps who the person is and their names. */
export const IDENTITY = 'mind.identity';
/** What a link from a record to the person it belongs to is called. */
export const OWNER_LABELS = { en: 'owner', vi: 'chủ sở hữu' } as const;
/** Names one person can list. */
export const IDENTITY_NAMES = 20;
export interface Identity {
  /** The contact who is the person using Lumen. */
  record: LinkedRecord | null;
  names: string[];
  checking: boolean;
  /** What the last check came to. `more` were held back so the list stays short; `partial` when older records were not read. */
  result: { at: number; records: number; found: number; waiting: number; linked: number; more: number; partial: boolean } | null;
}
/** Stands for everything a person added by hand: pasted text, single files, web pages. */
export const BY_HAND = 'hand';
export type ProfileKind = keyof typeof PROFILE_IDS;

/** ask: nothing is linked without a yes. clear: what the model is sure of is linked. all: every suggested link is made. */
export const AUTONOMY = ['ask', 'clear', 'all'] as const;
export type Autonomy = (typeof AUTONOMY)[number];

export interface MindSettings {
  running: boolean;
  autonomy: Autonomy;
  /** Whether chat answers may use the profile, matching memories and earlier conversations. */
  recall: boolean;
  /** Whether a model may read records in the background. Off until the user turns it on. */
  ai: boolean;
  /** Whether it may read the person's chat messages as well, for suggested updates of facts. Off until turned on. */
  aiChats: boolean;
  /** Whether it may also get lines from any record in which something stands out, to word questions about them. Off until turned on, for one provider and place. */
  aiQuestions: boolean;
  aiDaily: number;
  /** What background requests to cloud models may cost in a day, in US dollars. Null for no limit. */
  aiDailyUsd: number | null;
  /** The same for the background of all projects together. */
  everywhereUsd: number | null;
  /** How many of those requests may go to models without a known price while there is such a limit, as an amount cannot limit them. */
  everywhereUnpriced: number;
}

/** What a person saw beside the button that lets a model read in the background. */
export type SeenTerms = Pick<MindSettings, 'aiChats' | 'aiDaily' | 'aiDailyUsd'> & { readers: Pick<FinderModel, 'provider' | 'model' | 'place' | 'address'>[] };

export type SourceKind = 'folder' | 'zip' | 'upload';
export type FileState = 'done' | 'skipped' | 'failed' | 'missing';

export interface Source {
  id: string;
  kind: SourceKind;
  path: string;
  name: string;
  paused: boolean;
  /** Its records were deleted together. It stays paused until they are put back. */
  undone: boolean;
  /** Its records are being deleted, or began to be, because it is disconnected. */
  leaving: boolean;
  createdAt: number;
  scannedAt: number | null;
  error: string | null;
  /** `unneeded`: technical and empty files, which are in no other number. */
  files: Record<FileState | 'unneeded', number>;
  /** Files read only in part: a record holds the first 20,000 characters. */
  cut: number;
  /** Whether the words in its pictures and scans are read. Left out where nothing on this computer reads them. */
  pictures?: boolean;
}

export const EVENTS = ['added', 'updated', 'cut', 'missing', 'skipped', 'failed', 'linked', 'unlinked', 'captured', 'source', 'removed', 'profile', 'understood', 'suggested', 'advised', 'compared', 'error'] as const;
export type EventKind = (typeof EVENTS)[number];
/** The detail of an 'updated' event about files that were only moved or renamed. No kind of its own: an older Lumen would not know it. */
export const MOVED = 'moved';

/** What stands before a number in the detail of `added`: that many of these files are emails an earlier version had passed over. */
export const MAILS_NOW = 'mails:';

export interface MindEvent {
  id: number;
  ts: number;
  kind: EventKind;
  count: number;
  source: string | null;
  /** The source's id, while it is still connected. */
  sourceId: string | null;
  record: LinkedRecord | null;
  other: LinkedRecord | null;
  relationshipId: string | null;
  /** Whether the link this event made is still there to undo. */
  undoable: boolean;
  detail: string | null;
  /** What the request of a model step cost, null when its price is not known. Left out where nothing kept tells which request it was. */
  costUsd?: number | null;
  /** The run whose links this entry stands for, how many it made, and how many can be taken back with it. Only where links come run by run. */
  links?: { run: string; total: number; undoable: number };
  /** Why the summary was written, and the requests it took. Not known for older ones. */
  summary?: SummaryRow;
}

export type Phase = 'idle' | 'reading' | 'connecting' | 'understanding' | 'comparing' | 'asking' | 'paused';

export interface MindStatus {
  phase: Phase;
  /** macOS prepares itself for reading pictures. That happens once and can take a minute. */
  preparing?: true;
  /** The file or source being worked on. */
  current: string | null;
  done: number;
  total: number;
  lastPass: { at: number; ms: number; read: number; cut: number; linked: number } | null;
  nextPassAt: number | null;
  /** `summaryAt` is when the next summary may come, or null when nothing asks for one. */
  /** `first`: the page has not said yet which model will read. `ask`: the model is from another provider, or runs elsewhere, than the one the person said yes to. */
  ai: { summaryAt: number | null; usedToday: number; limit: number; state: 'off' | 'ready' | 'needs_model' | 'needs_key' | 'waiting' | 'first' | 'ask' | 'web'; lastError: string | null;
    /** One of the two models is closed to this project, as it used the web. Nothing is sent to that one. */
    closed: boolean;
    /** Ollama passed the model for summaries on to another computer when it was last asked, so nothing is sent and no summary comes. */
    elsewhere: boolean;
    /** Today's cost in US dollars, and how many of today's requests have no known cost. */
    spent: number; unpriced: number;
    /** Today's cost reached a limit, of this project or of all, so no cloud model is asked again before tomorrow. */
    costReached: boolean;
    /** The same for all projects together. `needs` is what the next request can cost at most, when there was no room for it. */
    everywhere: { usd: number; unpriced: number; reached: boolean; needs: number; /** The number of requests without a known price is what was reached. */ byNumber: boolean };
    /** The models that read in the background: one for connections, one for everything else. Mostly the same one. */
    models: { links: FinderModel | null; other: FinderModel | null };
    /** Whether the price of the model for everything else is known. Without one no amount can limit it. */
    priced: boolean;
    /** The models on another computer that would read records of this project for the first time. They wait until the page has said so. */
    first: FinderModel[];
    /** One of them is of a provider, or in a place, the person has not agreed to yet. Then it waits for a yes. */
    needsYes: boolean;
    /** The provider the background would ask, whose saved key was not read yet in this run while `state` is `needs_key`. */
    provider: string | null };
  settings: MindSettings;
  /** Whether a question about chosen records carries anything besides them: My profile, when it says something and answers may use it. */
  profileGoesAlong: boolean;
  /** Tells every open window what was deleted for good, so it forgets the words too. */
  erased: Erased;
  /** This start of Lumen. */
  run: string;
}

/** made: as Lumen made it. changed: the person renamed it or brought it back since. gone: one of its records is deleted. */
export type LinkState = 'made' | 'changed' | 'undone' | 'gone';

/** One link Lumen made by itself. `id` is its event, `link` and `revision` the link as it is now. */
export interface ImprovedLink {
  id: number;
  state: LinkState;
  record: LinkedRecord | null;
  other: LinkedRecord | null;
  label: string;
  reason: string | null;
  link: string | null;
  revision: number;
}

/** One pass that did something, or a day from before passes were kept apart (`day-…`). */
export interface ImprovementRun {
  id: string;
  began: number;
  ended: number;
  last: number;
  /** What a model read, by model, and what went wrong, by code. */
  steps: { kind: 'suggested' | 'compared' | 'understood' | 'error'; count: number; detail: string | null; /** As in Activity, for a step of one request. */ costUsd?: number | null }[];
  /** The first of them. `total` counts all. */
  links: ImprovedLink[];
  total: number;
  /** Links an undo of the whole run takes back. */
  undoable: number;
}

/** Everything that waits for the person's answer. `inputs` were added and not saved yet. */
export interface ImproveSummary {
  waiting: Record<'inputs' | 'connect' | 'duplicate' | 'verify' | 'facts', number>;
  /** The first records with something new about a fact, of `factRecords`. */
  facts: { record: LinkedRecord; count: number }[];
  factRecords: number;
}

/** What the undo of a run came to. `kept` were changed by the person since and stay. `gone` went with a deleted record before. */
export interface Improved { undone: number; kept: number; gone: number }

/** One thing that matters now, and the record it is about. */
/** `since` is when a model last wrote it. A point can stay for a while without being written again. */
export interface BriefPoint { topic: string; text: string; record?: string; since?: number }

export interface Brief {
  /** The whole summary as text. Versions before there were points show this. */
  text: string;
  questions: string[];
  steps: string[];
  model: string;
  ts: number;
  records: number;
  /** Which version of a summary this is. Older versions of Lumen wrote none and look past it. */
  form?: number;
  /** Only in a summary of an older version: writing it again was tried, so it does not happen by itself a second time. */
  tried?: boolean;
  /** One sentence on what matters now, with its points. */
  lead?: string;
  points?: BriefPoint[];
  locale?: 'en' | 'vi';
  /** Which records were deleted when the model began, as a hash. */
  gone?: string;
  /** Questions the person put away, so that they are not asked again. */
  away?: string[];
}

/** What is known of a rewrite of the summary beside its entry. */
export interface SummaryRow {
  why: 'deleted' | 'forgotten' | 'first' | 'form' | 'asked' | 'changed' | 'read';
  /** The requests it took, the newest first, when there were several. */
  steps?: { ts: number; count: number; costUsd?: number | null }[];
}

/** A summary as Home shows it. */
export interface BriefView {
  lead: string;
  /** `day` comes from the record itself: when it is due, or when an event starts. A model never writes one. */
  points: { topic: string; text: string; record: LinkedRecord | null; day?: { date: string; due: boolean } }[];
  questions: string[];
  model: string;
  ts: number;
}

export type StepKind = 'profile' | 'source' | 'overdue' | 'soon' | 'repeat' | 'birthday' | 'goal' | 'links' | 'duplicates' | 'failed' | 'unlinked' | 'suggested' | 'facts';

export interface NextStep {
  key: string;
  kind: StepKind;
  title: string;
  count: number;
  /** The day it falls on. */
  date?: string;
  record: LinkedRecord | null;
  /** The goal of the person it is about. */
  goal?: string;
  /** The record a suggested step is about. */
  about?: LinkedRecord;
  score: number;
  /** The first source with a file or folder that could not be read. */
  source?: string;
  /** For dated work and birthdays: the fact as "What next" on the record knows it, so an answer counts in both places. */
  fact?: { key: string; date: string; field: string; task: boolean; value?: string };
}

/** What Home counts. Each number has a list in Explorer with exactly those records. */
export interface HomeNumbers {
  records: number;
  changed: number; since: string;
  overdue: number; yesterday: string;
  soon: number; today: string; until: string;
  alone: number;
}

export interface Theme {
  label: string;
  count: number;
}

export interface Overview {
  /** Nothing is here yet, so Home shows the ways to begin. */
  start: boolean;
  profile: { name: string; complete: number };
  totals: { records: number; links: number; linked: number; datasets: number; files: number };
  themes: Theme[];
  flows: { source: string; target: string; count: number }[];
  steps: NextStep[];
  brief: BriefView | null;
  numbers: HomeNumbers;
  recent: (LinkedRecord & { updatedAt: number })[];
}

export type CaptureKind = 'ask' | 'note' | 'task' | 'memory' | 'link' | 'contact';
export interface Captured {
  kind: CaptureKind;
  record?: LinkedRecord;
  memoryId?: string;
  /** Whether the text was longer than a record holds. */
  cut?: boolean;
}
