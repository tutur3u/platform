'use client';

import { BridgeParamsContext } from '@tuturuuu/start-bridge/next/navigation';
import { type ReactNode, useMemo } from 'react';

// The Start catch-all supplies only _splat. Finance settings need the
// workspace that the dashboard layout has already resolved for this user.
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
