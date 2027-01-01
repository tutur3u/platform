import { CHANNEL, type Channel, isPrivate } from './news/entries.ts';

/** Experiments that a person can turn on. Each is off until somebody does. */
export const LABS = ['tabs', 'search', 'home', 'stage'] as const;
export type Lab = (typeof LABS)[number];
export type LabsState = Readonly<Record<Lab, boolean>>;

/** In a private version, the app's own Home is there for everybody and needs no switch. */
export const HOME_FOR_ALL = isPrivate(CHANNEL);

/** The file of the 3D figure comes along only in Dev. */
export const labsIn = (channel: Channel): readonly Lab[] => {
  if (!isPrivate(channel)) return ['search', 'home'];
  return channel === 'dev' ? ['search', 'stage'] : ['search'];
};

/**
 * The experiments that this build really has. Settings shows a switch only for
 * these, and the page Labs only if there is one. An experiment comes in here
 * together with what its switch turns on.
 */
export const LABS_HERE = labsIn(CHANNEL);

export const isLab = (value: unknown): value is Lab =>
  LABS.some((lab) => lab === value);
