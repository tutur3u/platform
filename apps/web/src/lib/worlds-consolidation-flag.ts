import 'server-only';

import {
  isWorkspaceUuidLiteral,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import { isFeatureEnabled } from '@/lib/feature-flags/server';
import { resolveWorldsConsolidationOrigin } from './worlds-app-url';

export async function isWorldsConsolidationActive(
  wsId: string
): Promise<boolean> {
  if (!resolveWorldsConsolidationOrigin()) return false;

  try {
    const workspaceId = isWorkspaceUuidLiteral(wsId)
      ? wsId
      : await normalizeWorkspaceId(wsId);
    return await isFeatureEnabled('worlds_consolidation', { workspaceId });
  } catch {
    return false;
  }
}
