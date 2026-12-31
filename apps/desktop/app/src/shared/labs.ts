import { CHANNEL } from './news/entries.ts';

/** Experiments that a person can turn on. Each is off until somebody does. */
export const LABS = ['tabs', 'search', 'home', 'stage'] as const;
export type Lab = (typeof LABS)[number];
export type LabsState = Readonly<Record<Lab, boolean>>;

/**
 * The experiments that this build really has. Settings shows a switch only for
 * these, and the page Labs only if there is one. An experiment comes in here
 * together with what its switch turns on.
 */
export const LABS_HERE: readonly Lab[] =
  CHANNEL === 'dev' ? ['search', 'home', 'stage'] : ['search', 'home'];

export const isLab = (value: unknown): value is Lab =>
  LABS.some((lab) => lab === value);
