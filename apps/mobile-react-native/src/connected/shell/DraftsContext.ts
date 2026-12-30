import { createContext, useContext, useState } from 'react';
import type { DraftPlace, UnsavedDrafts } from '../../state/unsaved-drafts';
import type { FeatureProps } from './features';

const DraftsContext = createContext<UnsavedDrafts | null>(null);
/** Around the shell, so that drafts outlive it. */
export const DraftsProvider = DraftsContext.Provider;

/** Where `feature` keeps its unsaved draft in this account and workspace. */
export function useDraftPlace<T>(
  { api, workspace }: Pick<FeatureProps, 'api' | 'workspace'>,
  feature: string
): DraftPlace<T> {
  const drafts = useContext(DraftsContext);
  if (!drafts) throw new Error('DraftsProvider is missing');
  // A feature starts again from nothing in another account or workspace.
  const [place] = useState(() =>
    drafts.place<T>(api.userId, workspace.id, feature)
  );
  return place;
}
