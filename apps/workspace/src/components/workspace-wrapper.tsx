import type { Workspace, WorkspaceProductTier } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { notFound } from 'next/navigation';
import { type ReactNode, Suspense } from 'react';
import { getAppWorkspace } from '@/lib/workspace';

export interface BaseParams {
  wsId: string;
}

export interface WorkspaceWrapperProps<
  TParams extends BaseParams = BaseParams,
> {
  params: Promise<TParams>;
  children: (
    props: {
      workspace: Workspace & {
        joined: boolean;
        tier: WorkspaceProductTier | null;
      };
      wsId: string;
      isPersonal: boolean;
      isRoot: boolean;
    } & Omit<TParams, 'wsId'>
  ) => ReactNode | Promise<ReactNode>;
  fallback?: ReactNode;
}

/**
 * Workspace-local drop-in for `@tuturuuu/ui/custom/workspace-wrapper` that
 * threads the verified satellite/shared-origin actor through `getAppWorkspace`
 * instead of falling back to an actorless cookie-backed Supabase lookup.
 */
export default async function WorkspaceWrapper<
  TParams extends BaseParams = BaseParams,
>({ params, children, fallback }: WorkspaceWrapperProps<TParams>) {
  const resolvedParams = await params;
  const { wsId } = resolvedParams;

  const workspace = await getAppWorkspace(wsId);

  if (!workspace) {
    console.error('Workspace not found:', wsId);
    notFound();
  }

  const { wsId: _, ...additionalParams } = resolvedParams;

  const childContent = await children({
    workspace,
    wsId: workspace.id,
    isPersonal: workspace.personal,
    isRoot: workspace.id === ROOT_WORKSPACE_ID,
    ...additionalParams,
  } as {
    workspace: Workspace & {
      joined: boolean;
      tier: WorkspaceProductTier | null;
    };
    wsId: string;
    isPersonal: boolean;
    isRoot: boolean;
  } & Omit<TParams, 'wsId'>);

  return <Suspense fallback={fallback}>{childContent}</Suspense>;
}
