import type { LinkedRecord } from '../db/links';
import type { Erased } from '../data/erase-types';

export const LIBRARY = 'mind-library';
export const PROFILES = 'mind-profile';
/** The dataset of the organizations the person belongs to. They are ordinary records. */
export const ORGANIZATIONS = 'mind-organizations';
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
  aiDaily: number;
}

export type SourceKind = 'folder' | 'zip' | 'upload';
export type FileState = 'done' | 'skipped' | 'failed' | 'missing';

export interface Source {
  id: string;
  kind: SourceKind;
  path: string;
  name: string;
  paused: boolean;
  createdAt: number;
  scannedAt: number | null;
  error: string | null;
  files: Record<FileState, number>;
  /** Files read only in part: a record holds the first 20,000 characters. */
  cut: number;
}

export const EVENTS = ['added', 'updated', 'cut', 'missing', 'skipped', 'failed', 'linked', 'unlinked', 'captured', 'source', 'removed', 'profile', 'understood', 'suggested', 'advised', 'compared', 'error'] as const;
export type EventKind = (typeof EVENTS)[number];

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
}

export type Phase = 'idle' | 'reading' | 'connecting' | 'understanding' | 'comparing' | 'paused';

export interface MindStatus {
  phase: Phase;
  /** The file or source being worked on. */
  current: string | null;
  done: number;
  total: number;
  lastPass: { at: number; ms: number; read: number; cut: number; linked: number } | null;
  nextPassAt: number | null;
  ai: { usedToday: number; limit: number; state: 'off' | 'ready' | 'needs_model' | 'needs_key' | 'waiting'; lastError: string | null;
    /** The provider the background would ask, whose saved key was not read yet in this run while `state` is `needs_key`. */
    provider: string | null };
  settings: MindSettings;
  /** Whether a question about chosen records carries anything besides them: My profile, when it says something and answers may use it. */
  profileGoesAlong: boolean;
  /** Tells every open window what was deleted for good, so it forgets the words too. */
  erased: Erased;
}

export interface Brief {
  text: string;
  questions: string[];
  steps: string[];
  model: string;
  ts: number;
  records: number;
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
  /** The profile makes this one matter more. */
  forYou: boolean;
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
  brief: Brief | null;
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
