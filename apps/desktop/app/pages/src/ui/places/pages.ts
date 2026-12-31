import type { ComponentType } from 'react';
import type { Source } from '../../../../src/shared/places/contract.ts';

/**
 * What an app shows for a workspace, one line for each. It gets its place from
 * the window. Whether it opens, and whether it may save, says its mode in
 * src/shared/places/modes.ts.
 */
export const WORKSPACE_PAGES: Readonly<
  Record<string, () => Promise<ComponentType<{ source: Source }>>>
> = {};
