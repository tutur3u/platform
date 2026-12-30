import type { WorkspaceItem, WorkspaceLimits } from './WorkspaceSwitcherScreen';

export type { WorkspaceItem, WorkspaceLimits };

export type AvatarImageSource = 'camera' | 'gallery';

export interface WorkspaceAvatarAsset {
  readonly uri: string;
  readonly name?: string;
  readonly mimeType?: string;
}

export interface CreateWorkspacePayload {
  readonly name: string;
  readonly avatar: WorkspaceAvatarAsset | null;
}

export interface CreateWorkspaceOutcome {
  readonly workspace?: WorkspaceItem;
  readonly avatarUploadFailed?: boolean;
}

export interface WorkspaceVisibilityItem extends WorkspaceItem {
  /** Deleted/archived workspaces are excluded from both visible and hidden sections. */
  readonly deleted?: boolean;
}

export interface WorkspacePropertiesRecord {
  readonly id: string;
  readonly name: string | null;
  readonly avatarUrl?: string | null;
  readonly personal?: boolean;
}

export interface WorkspacePropertiesSavePayload {
  readonly workspaceId: string;
  readonly name: string;
  readonly nameChanged: boolean;
  readonly avatar: WorkspaceAvatarAsset | null;
  readonly removeAvatar: boolean;
}

export interface WorkspaceDefaultCurrencySavePayload {
  readonly workspaceId: string;
  readonly currency: string;
}

export interface SupportedCurrency {
  readonly code: string;
  readonly name: string;
}

/** Exact currency list from Flutter `lib/core/utils/supported_currencies.dart`. */
export const SUPPORTED_CURRENCIES: readonly SupportedCurrency[] = [
  { code: 'AED', name: 'UAE Dirham' },
  { code: 'AUD', name: 'Australian Dollar' },
  { code: 'BRL', name: 'Brazilian Real' },
  { code: 'CAD', name: 'Canadian Dollar' },
  { code: 'CHF', name: 'Swiss Franc' },
  { code: 'CNY', name: 'Chinese Yuan' },
  { code: 'CZK', name: 'Czech Koruna' },
  { code: 'DKK', name: 'Danish Krone' },
  { code: 'EUR', name: 'Euro' },
  { code: 'GBP', name: 'British Pound' },
  { code: 'HKD', name: 'Hong Kong Dollar' },
  { code: 'HUF', name: 'Hungarian Forint' },
  { code: 'IDR', name: 'Indonesian Rupiah' },
  { code: 'INR', name: 'Indian Rupee' },
  { code: 'JPY', name: 'Japanese Yen' },
  { code: 'KRW', name: 'South Korean Won' },
  { code: 'MXN', name: 'Mexican Peso' },
  { code: 'MYR', name: 'Malaysian Ringgit' },
  { code: 'NOK', name: 'Norwegian Krone' },
  { code: 'NZD', name: 'New Zealand Dollar' },
  { code: 'PHP', name: 'Philippine Peso' },
  { code: 'PLN', name: 'Polish Zloty' },
  { code: 'SAR', name: 'Saudi Riyal' },
  { code: 'SEK', name: 'Swedish Krona' },
  { code: 'SGD', name: 'Singapore Dollar' },
  { code: 'THB', name: 'Thai Baht' },
  { code: 'TWD', name: 'Taiwan Dollar' },
  { code: 'USD', name: 'US Dollar' },
  { code: 'VND', name: 'Vietnamese Dong' },
  { code: 'ZAR', name: 'South African Rand' },
] as const;

export function normalizeCurrencyCode(
  currencyCode: string | null | undefined
): string {
  return (currencyCode ?? '').trim().toUpperCase();
}

export function getSupportedCurrency(
  currencyCode: string | null | undefined,
  currencies: readonly SupportedCurrency[] = SUPPORTED_CURRENCIES
): SupportedCurrency | null {
  const normalized = normalizeCurrencyCode(currencyCode);
  if (normalized.length === 0) return null;
  return currencies.find((item) => item.code === normalized) ?? null;
}

export function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error.trim();
  }
  return fallback;
}
