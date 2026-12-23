import type { LinkedRecord } from '../db/links';
import type { RecordData } from '../domain/fields';
import { ORGANIZATIONS, PROFILES } from '../mind/types';
import type { FinderModel } from '../review/types';

/** Read straight from what is saved. No model is asked. */
export const DATA_FIELDS = ['name', 'role', 'people'] as const;
/** Drafted by a model, one field per request. */
export const MODEL_FIELDS = ['about', 'goals', 'focus', 'preferences'] as const;
export const FILL_FIELDS = ['name', 'role', 'about', 'goals', 'focus', 'people', 'preferences'] as const;
/** For an organization `role` is what it does, `my_role` what the person does there, `preferences` how to write for it. */
export const ORGANIZATION_FILL = ['my_role', 'role', 'about', 'goals', 'focus', 'people', 'projects', 'preferences'] as const;
const ORGANIZATION_MODEL = ['role', ...MODEL_FIELDS] as const;
export type DataField = (typeof DATA_FIELDS)[number];
export type FillKind = 'me' | 'organization';
export type ModelField = (typeof ORGANIZATION_MODEL)[number];
export type FillField = (typeof FILL_FIELDS)[number] | (typeof ORGANIZATION_FILL)[number];
export const fillFields = (kind: FillKind): readonly FillField[] => kind === 'me' ? FILL_FIELDS : ORGANIZATION_FILL;
export const modelFields = (kind: FillKind): readonly ModelField[] => kind === 'me' ? MODEL_FIELDS : ORGANIZATION_MODEL;
export const isModelField = (field: FillField, kind: FillKind): field is ModelField => modelFields(kind).some((item) => item === field);

export { ORGANIZATIONS };
export const STATUSES = ['active', 'planned', 'inactive'] as const;
/** What an organization is to the person. An empty one is `member`: they belong to it. */
export const RELATIONSHIPS = ['member', 'client', 'partner', 'supplier', 'other'] as const;
export type Relationship = (typeof RELATIONSHIPS)[number];

/** Datasets that are never read for this. Money is nobody's profile, and the profile itself is given apart. A dataset about money
 * that the person made is read like any other, and the page says so. */
export const NEVER_READ: readonly string[] = [PROFILES, 'default-transactions'];

/** Something a draft rests on. `written` is what the field already said. */
export interface Source {
  /** The record's id, or `memory:` or `chat:` and an id. */
  key: string;
  kind: 'record' | 'memory' | 'chat' | 'written';
  title: string;
  /** A day the record names for itself, or when it last changed. */
  date: string | number | null;
  record?: LinkedRecord;
}

export interface Draft {
  field: FillField;
  text: string;
  /** What the field said when this was drafted. */
  before: string;
  sources: Source[];
  /** The model that wrote it. Absent when it was read straight from the records. */
  model?: string;
  /** The model did not see all of the text the field had, so this can only be added to it. */
  part?: boolean;
  at: number;
}

/**
 * Why a field stays empty. little: something was read and it does not say enough. none: there was nothing to read.
 * same: nothing new. contact: the person has not said which contact they are. model: no model is chosen.
 * changed: what would be sent is no longer what the person agreed to. interrupted: the person's own question stopped a
 * request that had left this computer. failed: `error` says why.
 */
export type Outcome = { field: FillField; reason: 'little' | 'none' | 'same' | 'contact' | 'model' | 'changed' | 'interrupted' | 'erased' | 'failed'; error?: string };

export interface FillOptions {
  /** Whether questions the person asked in chats may be read. Off until they turn it on. */
  chats: boolean;
  /** Datasets that are left out. */
  datasets: string[];
  /** Records, memories and chats that are left out, by source key. */
  sources: string[];
}

export interface FillState {
  /** Models to choose from, one on this computer first. */
  models: FinderModel[];
  options: Omit<FillOptions, 'sources'> & { sources: Source[] };
  running: { field: ModelField; done: number; total: number } | null;
  drafts: Draft[];
  outcomes: Outcome[];
  /** Filled fields that still say what was accepted, with what they said before. */
  undo: { field: FillField; before: string }[];
}

/** What one request would send. `key` stands for its exact text. */
export interface PlannedField { field: ModelField; key: string; sources: Source[] }
export interface Plan { model: FinderModel; fields: PlannedField[]; outcomes: Outcome[] }

export interface Connected { record: LinkedRecord; label: string; date: string | number }
export interface ConnectedList {
  /** The contact who is the person, or null when they have not chosen one. */
  me: LinkedRecord | null;
  total: number;
  items: Connected[];
}

/** Records that name an organization and are not linked to it. `total` can be more than the ones that are named here. */
export interface Unlinked { total: number; items: LinkedRecord[] }
/** A link that was just made, as it was then, so taking it back never takes one that somebody changed since. */
export interface MadeLink { id: string; revision: number }

export interface Organization {
  id: string; name: string; data: RecordData; relationship: Relationship;
  /** The other organization that this one is part of. What the person is to one says nothing about the other. */
  parent: string | null;
}
/** Whether the person belongs to it. A client, a partner or a supplier is never taken for an organization of theirs. */
export const isOwn = ({ relationship }: Pick<Organization, 'relationship'>) => relationship === 'member';
/** Which organization this project is about: the primary one, none, or a chosen one by its id. */
export type ProjectChoice = 'primary' | 'none' | (string & {});
export interface OrganizationList {
  organizations: Organization[];
  primary: string | null;
  project: ProjectChoice;
  /** The one chosen for this project was deleted or is not theirs any more, so none is used until the person chooses again. */
  gone?: boolean;
  /** The one whose facts go into prompts here. */
  current: string | null;
}

/**
 * Why Lumen asks about a name. contact: the person's own contact says it. role: a record gives the person a role there.
 * domain: their mail address is there. people: `n` contacts are there. field: `n` records name it as their organization or client.
 */
export interface Reason { kind: 'contact' | 'role' | 'domain' | 'people' | 'field'; n: number; text?: string; sources: Source[] }
export interface Candidate {
  name: string;
  /** The same name as it was written elsewhere. */
  spellings: string[];
  reasons: Reason[];
  /** Organizations in the dataset that may be this one under another name. */
  like: string[];
  /** The person said "client or partner" before there was a place for those, so they can say which now. */
  partner?: true;
}
/** What is kept so Lumen does not ask again. `partner` is from earlier versions, which had no place for a client. */
export type Answer = 'no' | 'partner';
export interface Found { candidates: Candidate[]; answered: { name: string; answer: 'no' }[] }
