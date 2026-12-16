'use client';

import { WorkspaceSelect as SharedWorkspaceSelect } from '@tuturuuu/ui/custom/workspace-select';
import { TTR_URL } from '@/constants/common';
import { fetchWorkspaces } from './actions';

/** Switching workspaces lands on the target's document list. */
export function workspaceLandingPath({ nextSlug }: { nextSlug: string }) {
  return `/${nextSlug}`;
}

export function WorkspaceSelect({
  wsId,
  hideLeading,
  standalone,
}: {
  wsId: string;
  hideLeading?: boolean;
  standalone?: boolean;
}) {
  return (
    <SharedWorkspaceSelect
      wsId={wsId}
      hideLeading={hideLeading}
      standalone={standalone}
      fetchWorkspaces={fetchWorkspaces}
      resolveNextPathname={workspaceLandingPath}
      platformWorkspaceSetupUrl={TTR_URL}
    />
  );
}
