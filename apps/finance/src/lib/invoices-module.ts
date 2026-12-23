/**
 * Workspace config that switches Finance's Invoices module on. Stored in
 * `workspace_configs`; only the literal `true` enables it, so a missing row or
 * any other value keeps the module off.
 */
export const FINANCE_INVOICES_CONFIG_ID = 'ENABLE_FINANCE_INVOICES';

/**
 * `unknown` means the setting could not be read. It never opens invoices, and
 * it is never shown as off: people get a retry instead of an enable button.
 */
export type FinanceInvoicesState = 'on' | 'off' | 'unknown';

export function isFinanceInvoicesConfigEnabled(
  value: string | null | undefined
) {
  return value === 'true';
}
