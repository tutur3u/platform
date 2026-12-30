import type { UpdateBlock } from '../private-update/enrollment.ts';

/** Unsent text comes last, so that it never hides one of the others. */
const ORDER = ['chooser', 'computer', 'engine', 'draft'] as const;

/** What holds an update back now, or false. */
export const firstBlock = (
  is: Readonly<Record<UpdateBlock, boolean>>
): false | UpdateBlock => ORDER.find((what) => is[what]) ?? false;

/**
 * Whether the window may close for an update that the person has asked for. It
 * asks about unsent text by itself, and nothing else can be given up there.
 */
export const mayCloseFor = (block: false | UpdateBlock): boolean =>
  block === false || block === 'draft';
