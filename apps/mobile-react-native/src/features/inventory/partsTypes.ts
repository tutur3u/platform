import type { InventoryScanResult } from './types';

export type InventorySalesPricingMode = 'legacy' | 'scheduled';

export interface InventorySalesPeriodOption {
  readonly id: string;
  readonly name: string;
  readonly saleCount: number;
  readonly archived: boolean;
  readonly pricingMode?: InventorySalesPricingMode;
}

export interface InventorySalePeriodRef {
  readonly id: string;
  readonly name: string;
  readonly pricingMode?: InventorySalesPricingMode;
}

export interface InventorySaleSummary {
  readonly id: string;
  readonly notice?: string | null;
  readonly note?: string | null;
  readonly paidAmount: string | number;
  readonly itemsCount: number;
  readonly totalQuantity: string | number;
  readonly owners: readonly string[];
  readonly source: 'finance_invoice' | 'checkout_session' | (string & {});
  readonly createdAt?: string | null;
  readonly completedAt?: string | null;
  readonly walletName?: string | null;
  readonly categoryName?: string | null;
  readonly customerName?: string | null;
  readonly creatorName?: string | null;
  readonly currency?: string | null;
  readonly period?: InventorySalePeriodRef | null;
  readonly pendingSync?: boolean;
  readonly pendingCreate?: boolean;
  readonly [extra: string]: unknown;
}

export interface InventorySaleLine {
  readonly productId: string;
  readonly productName: string;
  readonly quantity: string | number;
  readonly price: string | number;
  readonly unitId: string;
  readonly warehouseId: string;
  readonly ownerId?: string | null;
  readonly ownerName?: string | null;
  readonly unitName?: string | null;
  readonly warehouseName?: string | null;
  readonly currency?: string | null;
  readonly [extra: string]: unknown;
}

export interface InventorySaleDetail {
  readonly id: string;
  readonly notice?: string | null;
  readonly note?: string | null;
  readonly paidAmount: string | number;
  readonly itemsCount: number;
  readonly totalQuantity: string | number;
  readonly owners: readonly string[];
  readonly lines: readonly InventorySaleLine[];
  readonly source: 'finance_invoice' | 'checkout_session' | (string & {});
  readonly createdAt?: string | null;
  readonly completedAt?: string | null;
  readonly walletId?: string | null;
  readonly walletName?: string | null;
  readonly categoryId?: string | null;
  readonly categoryName?: string | null;
  readonly customerId?: string | null;
  readonly customerName?: string | null;
  readonly creatorName?: string | null;
  readonly currency?: string | null;
  readonly period?: InventorySalePeriodRef | null;
  readonly pendingCreate?: boolean;
  readonly pendingDelete?: boolean;
  readonly [extra: string]: unknown;
}

export interface InventoryCurrencyTotal {
  readonly currency: string;
  readonly totalMinor: bigint;
}

export interface InventorySalesTotalsResult {
  readonly byCurrency: readonly InventoryCurrencyTotal[];
  readonly unknownCurrencyCount: number;
  readonly unreadableAmountCount: number;
  readonly sampleCount: number;
}

export type InventorySaleDetailState =
  | 'loading'
  | 'ready'
  | 'error'
  | 'not-found'
  | 'no-permission'
  | 'deleted-locally';

export type InventoryScanCameraPermission =
  | 'undetermined'
  | 'granted'
  | 'denied'
  | 'unavailable';

export interface InventoryScanCameraRenderProps {
  /** True only while the scan sheet is open, permitted, and ready to read frames. */
  readonly active: boolean;
  /** Call when the camera reads a barcode or QR payload in the current frame. */
  readonly onCodeDetected: (rawCode: string) => void;
  /** Call when no barcode/QR code is visible in the frame so a repeat scan is allowed. */
  readonly onFrameEmpty?: () => void;
  /** Call if the camera fails or loses permission while open. */
  readonly onError?: (reason: 'permission-denied' | 'unavailable') => void;
}

export type InventoryScanLookupResult =
  | {
      readonly status: 'found';
      readonly productId: string;
      readonly productName?: string;
    }
  | { readonly status: 'search'; readonly query: string }
  | { readonly status: 'not-found'; readonly code: string }
  | { readonly status: 'unsupported'; readonly code: string }
  | { readonly status: 'error'; readonly message?: string };

export interface InventoryScanFrameState {
  readonly activeCode: string | null;
}

export interface InventoryScanFrameDecision {
  readonly accepted: boolean;
  readonly code: string | null;
  readonly nextState: InventoryScanFrameState;
}

export type InventoryScanResolveHandler = (
  parsed: InventoryScanResult,
  rawCode: string
) => InventoryScanLookupResult | Promise<InventoryScanLookupResult>;

export interface FormattedExactMoney {
  readonly text: string;
  readonly accessibilityLabel: string;
}
