export const WORK_KINDS = ['read', 'add', 'connect', 'compare', 'summary', 'questions', 'mind', 'index', 'model', 'speech'] as const;
/** What kind of work it is. A new one needs its words `work.kind.…` in both languages. */
export type WorkKind = (typeof WORK_KINDS)[number];
/** working: it goes on now. paused: the person stopped it for a while. waiting: it goes on by itself, or once `why` is settled. attention: it cannot go on without the person. */
export type WorkState = 'working' | 'paused' | 'waiting' | 'attention';
export const WORK_ACTIONS = ['pause', 'resume', 'stop', 'retry', 'close'] as const;
export type WorkAction = (typeof WORK_ACTIONS)[number];

/** Something that takes time. */
export interface WorkJob {
  /** The same as long as the job lasts, and no other job has it. */
  id: string;
  kind: WorkKind;
  state: WorkState;
  /** The folder, file or model it is about. */
  name?: string;
  done?: number;
  /** Left out while nobody knows it. Nothing is ever guessed. */
  total?: number;
  unit?: 'files' | 'records' | 'bytes';
  /** The file it is at. */
  current?: string;
  secondsLeft?: number;
  startedAt?: number;
  /** Why it waits or cannot go on: one of WAITS, or a code of Lumen's errors. */
  why?: string;
  model?: string;
  /** What it has cost so far, in US dollars, and how many of its requests have no known cost. */
  costUsd?: number;
  unpriced?: number;
  /** What the person can do with it now. */
  can?: WorkAction[];
}
/** The job of the model that reads by itself. Stop switches that off for the project, so that nothing begins again. */
export const THINK = 'think';
/** Reasons to wait that are no errors. */
export const WAITS = ['turn', 'soon', 'needs_model', 'needs_key', 'first', 'ask', 'limit'] as const;

export interface WorkSource {
  /** Every open window asks for this about once a second while something runs, so it reads no file and asks no model. */
  jobs: () => WorkJob[];
  act?: (id: string, action: WorkAction) => void;
  /** What holds even when the job has just ended or changed. */
  always?: (id: string, action: WorkAction) => boolean;
}

/** Files of all folders, zips and additions together. */
export interface WorkFiles { read: number; unread: number }
export interface Work { jobs: WorkJob[]; files: WorkFiles }
