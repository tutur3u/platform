'use client';

import { BridgeParamsContext } from '@tuturuuu/start-bridge/next/navigation';
import { type ReactNode, useMemo } from 'react';

/**
 * Admin serves every page through one Start catch-all route, so TanStack only
 * matches `_splat`. This supplies the App Router `[wsId]` segment, exactly as
 * it appears in the URL, to client `useParams()` under the bridge.
 */
export function WorkspaceRouteParams({
  wsId,
  children,
}: {
  wsId: string;
  children: ReactNode;
}) {
  const params = useMemo(() => ({ wsId }), [wsId]);
  return <BridgeParamsContext value={params}>{children}</BridgeParamsContext>;
}
