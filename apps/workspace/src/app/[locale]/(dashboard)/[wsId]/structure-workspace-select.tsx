'use client';

import { WorkspaceSelectRevealProvider } from '@tuturuuu/ui/custom/workspace-select-reveal';
import type { LaunchableWorkspace } from '@tuturuuu/utils/launchable-apps';
import dynamic from 'next/dynamic';
import { type ReactNode, Suspense } from 'react';

const WorkspaceSelect = dynamic(
  () => import('./workspace-select').then((module) => module.WorkspaceSelect),
  {
    loading: () => (
      <div className="h-10 w-full animate-pulse rounded-lg bg-foreground/5" />
    ),
    ssr: false,
  }
);

interface StructureWorkspaceSelectProps {
  disableCreateNewWorkspace: boolean;
  /** Shows the avatar only, as in the rail. */
  hideLeading?: boolean;
  userId?: string;
  wsId: string;
}

export function StructureWorkspaceSelect({
  userId,
  ...props
}: StructureWorkspaceSelectProps) {
  return (
    <Suspense
      key={userId}
      fallback={
        <div className="h-8 w-full animate-pulse rounded-md bg-foreground/5" />
      }
    >
      <WorkspaceSelect {...props} standalone />
    </Suspense>
  );
}

/**
 * What stays of Home's sidebar in the desktop app. The app's own bar opens the
 * apps, so no links are left for a sidebar there: the workspace menu and a
 * running timer sit in one row above the page.
 */
export function StructureTopRow({
  children,
  initialWorkspace,
  ...props
}: StructureWorkspaceSelectProps & {
  children?: ReactNode;
  initialWorkspace: LaunchableWorkspace;
}) {
  return (
    <WorkspaceSelectRevealProvider initialWorkspace={initialWorkspace}>
      <div className="w-60 min-w-0">
        <StructureWorkspaceSelect {...props} />
      </div>
      {children}
    </WorkspaceSelectRevealProvider>
  );
}
