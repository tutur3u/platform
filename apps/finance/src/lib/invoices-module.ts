import { getWorkspaceConfig } from '@tuturuuu/utils/workspace-helper';

/**
 * Workspace config that switches Finance's Invoices module on. Stored in
 * `workspace_configs`; only the literal `true` enables it, so a missing row,
 * any other value, or a failed lookup keeps the module off.
 */
export const FINANCE_INVOICES_CONFIG_ID = 'ENABLE_FINANCE_INVOICES';

export function isFinanceInvoicesConfigEnabled(
  value: string | null | undefined
) {
  return value?.trim().toLowerCase() === 'true';
}

/** Page-side read. `getWorkspaceConfig` returns null on lookup errors. */
export async function isFinanceInvoicesEnabled(wsId: string) {
  return isFinanceInvoicesConfigEnabled(
    await getWorkspaceConfig(wsId, FINANCE_INVOICES_CONFIG_ID)
  );
}
