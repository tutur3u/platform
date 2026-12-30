import { type Messages } from '../../l10n';

export type StorefrontStatus = 'draft' | 'published' | 'paused' | 'archived';
export type StorefrontStatusFilter = 'all' | StorefrontStatus;
export type StorefrontVisibility = 'private' | 'public';
export type StorefrontCheckoutMode =
  | 'disabled'
  | 'polar'
  | 'square_terminal'
  | 'simulated';
export type StorefrontThemePreset =
  | 'minimal'
  | 'editorial'
  | 'boutique'
  | 'catalog';
export type StorefrontLayoutStyle = 'grid' | 'list' | 'feature';
export type StorefrontSurfaceStyle = 'solid' | 'soft' | 'glass';
export type StorefrontCornerStyle = 'compact' | 'rounded' | 'soft';

export interface Storefront {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  currency: string;
  status: StorefrontStatus;
  visibility: StorefrontVisibility;
  checkoutMode?: StorefrontCheckoutMode | string;
  accentColor?: string | null;
  themePreset: StorefrontThemePreset;
  layoutStyle: StorefrontLayoutStyle;
  surfaceStyle: StorefrontSurfaceStyle;
  cornerStyle: StorefrontCornerStyle;
  showInventoryBadges: boolean;
  analyticsEnabled: boolean;
  listingsCount: number;
  pendingSync?: boolean;
  readonly [extra: string]: unknown;
}

export interface StorefrontDraft {
  id?: string;
  name: string;
  slug: string;
  description: string | null;
  currency: string;
  status: StorefrontStatus;
  visibility: StorefrontVisibility;
  checkoutMode: StorefrontCheckoutMode | string;
  accentColor?: string | null;
  themePreset: StorefrontThemePreset;
  layoutStyle: StorefrontLayoutStyle;
  surfaceStyle: StorefrontSurfaceStyle;
  cornerStyle: StorefrontCornerStyle;
  showInventoryBadges: boolean;
  analyticsEnabled: boolean;
  readonly [extra: string]: unknown;
}

export interface StorefrontListing {
  id: string;
  /** A bundle has its own form on the website; without a type it is a product. */
  listingType?: 'product' | 'bundle';
  productId: string;
  unitId: string;
  warehouseId: string;
  title: string;
  description?: string | null;
  /** Whole number of the currency's smallest unit, see `listingPrice.ts`. */
  price: number;
  compareAtPrice?: number | null;
  status: StorefrontStatus;
  maxPerOrder: number;
  sortOrder?: number;
  pendingSync?: boolean;
  readonly [extra: string]: unknown;
}

export interface StorefrontListingDraft {
  id?: string;
  listingType: 'product';
  productId: string;
  unitId: string;
  warehouseId: string;
  title: string;
  description: string | null;
  /** Whole number of the currency's smallest unit, see `listingPrice.ts`. */
  price: number;
  compareAtPrice: number | null;
  status: StorefrontStatus;
  maxPerOrder: number;
  readonly [extra: string]: unknown;
}

export interface StorefrontStockOption {
  unitId: string;
  unitName: string;
  warehouseId: string;
  warehouseName: string;
  amount: number | null;
  price: number;
}

export interface StorefrontProductOption {
  id: string;
  name: string;
  stockRows: readonly StorefrontStockOption[];
}

export function slugifyStorefrontName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildStorefrontPreviewUrl(slug: string): string {
  return `https://storefront.tuturuuu.com/${encodeURIComponent(slug.trim())}`;
}

export function labelForStorefrontStatus(
  m: Messages,
  status: StorefrontStatusFilter
): string {
  switch (status) {
    case 'all':
      return m.storefrontStatusAll;
    case 'published':
      return m.storefrontStatusPublished;
    case 'draft':
      return m.storefrontStatusDraft;
    case 'paused':
      return m.storefrontStatusPaused;
    case 'archived':
      return m.storefrontStatusArchived;
  }
}

export function labelForStorefrontVisibility(
  m: Messages,
  visibility: StorefrontVisibility
): string {
  return visibility === 'public'
    ? m.storefrontVisibilityPublic
    : m.storefrontVisibilityPrivate;
}
