import { formatMessage, type Locale } from '../../l10n';
import { parseHttpUrl } from '../../logic/shared/url';

export type InventoryProductStatusFilter = 'active' | 'archived' | 'all';
export type InventoryStockFilter = 'any' | 'low' | 'out' | 'unlimited';
export type InventoryProductSort = 'newest' | 'oldest' | 'nameAsc' | 'nameDesc';
export type InventorySalesPeriodScope = 'all' | 'allowlist' | 'blocklist';
export type InventoryCatalogSection =
  | 'owners'
  | 'categories'
  | 'manufacturers'
  | 'units'
  | 'warehouses'
  | 'financeCategories';

export interface InventoryOption {
  id: string;
  name: string;
}

export interface InventoryStockRow {
  id: string;
  warehouseId: string;
  warehouseName: string;
  unitId: string;
  unitName: string;
  /** Null means unlimited stock. */
  amount: number | null;
  minAmount: number | null;
  price: number | string;
}

export interface InventoryProduct {
  id: string;
  name: string;
  description?: string | null;
  usage?: string | null;
  archived?: boolean;
  avatarUrl?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  manufacturerId?: string | null;
  manufacturerName?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  financeCategoryId?: string | null;
  financeCategoryName?: string | null;
  stockRows: readonly InventoryStockRow[];
  readonly [extra: string]: unknown;
}

export interface InventoryStockHistoryEntry {
  id: string;
  delta: number;
  resultingAmount: number | null;
  warehouseName?: string | null;
  unitName?: string | null;
  actorName?: string | null;
  occurredAt: string;
}

export interface InventoryStockHealth {
  status: 'ready' | 'loading' | 'denied' | 'unavailable';
  incomplete?: boolean;
  asOfUtc?: string | null;
  activeProducts?: number | null;
  lowStockRows?: number | null;
  outOfStockRows?: number | null;
  unconfiguredProducts?: number | null;
  unlimitedRows?: number | null;
}

export interface InventorySalesPeriod {
  id: string;
  name: string;
  description?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  archived: boolean;
  productScope: InventorySalesPeriodScope;
  productIds: readonly string[];
  readonly [extra: string]: unknown;
}

export interface InventorySalesPeriodDraft {
  id?: string;
  name: string;
  description: string | null;
  startsAt: string | null;
  endsAt: string | null;
  archived?: boolean;
  productScope: InventorySalesPeriodScope;
  productIds: readonly string[];
  readonly [extra: string]: unknown;
}

export interface InventoryAuditLogEntry {
  id: string;
  eventKind: string;
  summary: string;
  entityLabel?: string | null;
  actorDisplayName?: string | null;
  occurredAt: string;
  changedFields: readonly string[];
  before?: Readonly<Record<string, string>>;
  after?: Readonly<Record<string, string>>;
}

export interface InventoryProductStockInput {
  warehouseId: string;
  unitId: string;
  amount: number | null;
  minAmount: number | null;
  price: number;
}

export interface InventoryProductDraft {
  id?: string;
  name: string;
  description: string | null;
  usage: string | null;
  categoryId: string;
  ownerId: string;
  manufacturerId: string | null;
  financeCategoryId: string | null;
  stockRows?: readonly InventoryProductStockInput[];
  readonly [extra: string]: unknown;
}

export type InventoryScanResult =
  | { kind: 'product'; productId: string }
  | { kind: 'search'; query: string }
  | { kind: 'unsupported' };

export const INVENTORY_SCAN_MAX_SEARCH_LENGTH = 500;

const PRODUCT_PATH_PREFIX = '/inventory/products/';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const URI_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function extractPathname(href: string): string | null {
  const schemeSep = href.indexOf('://');
  if (schemeSep === -1) return null;
  const afterScheme = href.slice(schemeSep + 3);
  const pathStart = afterScheme.indexOf('/');
  if (pathStart === -1) return null;
  const rest = afterScheme.slice(pathStart);
  const cutIndex = rest.search(/[?#]/);
  return cutIndex === -1 ? rest : rest.slice(0, cutIndex);
}

/**
 * Resolves a scanned inventory code: only HTTPS Tuturuuu product links resolve
 * to a product ID; non-HTTPS schemes and strings over 500 chars are rejected.
 */
export function resolveInventoryScan(
  raw: string | null | undefined,
  allowedHosts: readonly string[] = ['tuturuuu.com', 'www.tuturuuu.com']
): InventoryScanResult | null {
  const value = raw?.trim() ?? '';
  if (value.length === 0) return null;
  if (URI_SCHEME_PATTERN.test(value)) {
    const parsed = parseHttpUrl(value);
    if (parsed === null || parsed.scheme !== 'https') {
      return { kind: 'unsupported' };
    }
    const normalizedHosts = allowedHosts.map((host) => host.toLowerCase());
    if (!normalizedHosts.includes(parsed.host.toLowerCase())) {
      return { kind: 'unsupported' };
    }
    const pathname = extractPathname(parsed.href);
    if (pathname === null || !pathname.startsWith(PRODUCT_PATH_PREFIX)) {
      return { kind: 'unsupported' };
    }
    const productId = pathname.slice(PRODUCT_PATH_PREFIX.length);
    return UUID_PATTERN.test(productId)
      ? { kind: 'product', productId: productId.toLowerCase() }
      : { kind: 'unsupported' };
  }
  if (value.length > INVENTORY_SCAN_MAX_SEARCH_LENGTH) {
    return { kind: 'unsupported' };
  }
  return { kind: 'search', query: value };
}

export function formatInventoryPlural(
  template: string,
  count: number,
  locale: Locale = 'en'
): string {
  return formatMessage(template, { count }, locale);
}
