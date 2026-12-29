// Non-private builds omit the updater and its signing policy from the archive.
import type {
  privateUpdates as updater,
  returnsToLastBuild as returns,
} from './private-update/start.ts';

export const privateUpdates: typeof updater = () => {};
export const returnsToLastBuild: typeof returns = async () => false;
