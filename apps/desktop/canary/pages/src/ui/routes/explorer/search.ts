import type { InputStatus } from '../../../data/raw-types';
import { type EventGroup, groupOf, isEventGroup } from '../../../mind/event-groups';
import { FILE_KINDS, type FileKind, IMPORT_STATES, type ImportState } from '../../../mind/import-states';
import { type ListSearch, parseList } from '../../lib/explorer-query';

type Raw = Record<string, unknown>;
const text = (value: unknown, most = 200) => typeof value === 'string' && value ? value.slice(0, most) : undefined;

/** Open on any tab of Explorer: Add data, and the details of Autopilot. */
export interface FrameSearch { add?: boolean; autopilot?: boolean }
const parseFrame = (search: Raw): FrameSearch => ({ add: search.add === true || undefined, autopilot: search.autopilot === true || undefined });

export interface RecordsSearch extends FrameSearch, ListSearch {
  /** The record open in the side panel. */
  record?: string;
}
export const parseRecords = (search: Raw): RecordsSearch => ({ ...parseFrame(search), ...parseList(search), record: text(search.record) });

export interface CollectionSearch extends FrameSearch, ListSearch {
  record?: string;
  /** Only records whose tags include this one. */
  tag?: string;
  /** Tasks only: open, overdue or done. */
  status?: 'open' | 'overdue' | 'done';
  /** From addresses made before Sources had its own page. */
  layer?: 'raw';
  input?: string;
}
export const parseCollection = (search: Raw): CollectionSearch => ({
  ...parseFrame(search), ...parseList(search), record: text(search.record), tag: text(search.tag),
  status: search.status === 'open' || search.status === 'overdue' || search.status === 'done' ? search.status : undefined,
  layer: search.layer === 'raw' ? 'raw' : undefined, input: text(search.input),
});

export const INPUT_STATES = ['review', 'raw', 'processed', 'needs-extract', 'discarded'] as const satisfies readonly InputStatus[];
export interface SourcesSearch extends FrameSearch {
  /** BY_HAND, to start at what was added by hand. Any other source has a page of its own. */
  source?: string;
  /** The original input open in its dialog. */
  input?: string;
  /** Only inputs in this state, and only those of this collection. */
  state?: InputStatus;
  collection?: string;
}
export const parseSources = (search: Raw): SourcesSearch => ({
  ...parseFrame(search), source: text(search.source), input: text(search.input), collection: text(search.collection),
  state: INPUT_STATES.find((state) => state === search.state),
});

/** The page of one folder or zip, and which of its files are listed. */
export interface ImportSearch extends FrameSearch { state?: ImportState; reason?: string; folder?: string; kind?: FileKind; q?: string }
export const parseImport = (search: Raw): ImportSearch => ({
  ...parseFrame(search), state: IMPORT_STATES.find((state) => state === search.state), reason: text(search.reason, 64), folder: text(search.folder, 1_000),
  kind: FILE_KINDS.find((kind) => kind === search.kind), q: text(search.q),
});

export interface ActivitySearch extends FrameSearch {
  show?: EventGroup;
  /** Starts at what waits for an answer. */
  review?: boolean;
}
export const parseActivity = (search: Raw): ActivitySearch => ({ ...parseFrame(search), show: isEventGroup(search.show) ? search.show : groupOf(search.kind), review: search.review === true || undefined });
