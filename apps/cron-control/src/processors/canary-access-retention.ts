import { callMaintenanceRpc } from './maintenance-rpc';
import type { ProcessorContext, ProcessorResult } from './types';

/** Deletes ended Canary invitations and lifted blocks, with their addresses. */
export function cleanCanaryAccess(
  context: ProcessorContext
): Promise<ProcessorResult> {
  return callMaintenanceRpc(
    context,
    'canary_cleanup',
    ['invitations', 'blocks'],
    ['late']
  );
}
