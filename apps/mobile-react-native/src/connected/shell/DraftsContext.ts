import { createContext, useContext, useState } from 'react';
import type { DraftPlace, UnsavedDrafts } from '../../state/unsaved-drafts';
import type { FeatureProps } from './features';

const DraftsContext = createContext<UnsavedDrafts | null>(null);
/** Around the shell, so that drafts outlive it. */
export const DraftsProvider = DraftsContext.Provider;

export function useDrafts(): UnsavedDrafts {
  const drafts = useContext(DraftsContext);
  if (!drafts) throw new Error('DraftsProvider is missing');
  return drafts;
}

/** Where `feature` keeps its unsaved draft in this account and workspace. */
export function useDraftPlace<T>(
  { api, workspace }: Pick<FeatureProps, 'api' | 'workspace'>,
  feature: string
): DraftPlace<T> {
  const drafts = useDrafts();
  // A feature starts again from nothing in another account or workspace.
  const [place] = useState(() =>
    drafts.place<T>(api.userId, workspace.id, feature)
  );
  return place;
}

/** The workspaces where `feature` has an unsaved draft, as of this render. */
export const useDraftWorkspaces = (
  userId: string,
  feature: string
): readonly string[] => useDrafts().workspacesOf(userId, feature);
