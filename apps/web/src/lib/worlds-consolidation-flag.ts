import 'server-only';

import { isAppMounted } from '@tuturuuu/utils/app-mounts';
import {
  isWorkspaceUuidLiteral,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import { isFeatureEnabled } from '@/lib/feature-flags/server';

export async function isWorldsConsolidationActive(
  wsId: string
): Promise<boolean> {
  if (isAppMounted('worlds')) return true;

  try {
    const workspaceId = isWorkspaceUuidLiteral(wsId)
      ? wsId
      : await normalizeWorkspaceId(wsId);
    return await isFeatureEnabled('worlds_consolidation', { workspaceId });
  } catch {
    return false;
  }
}
