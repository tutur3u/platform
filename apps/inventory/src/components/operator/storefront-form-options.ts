import { canUseStorefrontCurrency } from '@tuturuuu/inventory-core/commerce/storefront-currency';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  type InventoryPolarEnvironment,
  type InventoryStorefrontCheckoutMode,
  type InventoryStorefrontCornerStyle,
  type InventoryStorefrontLayoutStyle,
  type InventoryStorefrontSectionPayload,
  type InventoryStorefrontStatus,
  type InventoryStorefrontSurfaceStyle,
  type InventoryStorefrontThemePreset,
  type InventoryStorefrontVisibility,
  SUPPORTED_POLAR_CURRENCIES,
} from '@tuturuuu/internal-api/inventory';

export const storefrontStatuses: InventoryStorefrontStatus[] = [
  'draft',
  'published',
  'paused',
];

export const polarEnvironments: InventoryPolarEnvironment[] = [
  'sandbox',
  'production',
];

export const storefrontVisibilities: InventoryStorefrontVisibility[] = [
  'public',
  'private',
];

export const checkoutModes: InventoryStorefrontCheckoutMode[] = [
  'cash',
  'polar',
  'square_pos',
  'square_terminal',
  'simulated',
  'disabled',
];

export const themePresets: InventoryStorefrontThemePreset[] = [
  'minimal',
  'editorial',
  'boutique',
  'catalog',
];

export const layoutStyles: InventoryStorefrontLayoutStyle[] = [
  'grid',
  'list',
  'feature',
];

export const surfaceStyles: InventoryStorefrontSurfaceStyle[] = [
  'solid',
  'soft',
  'glass',
];

export const cornerStyles: InventoryStorefrontCornerStyle[] = [
  'compact',
  'rounded',
  'soft',
];

/** The storefront's own currency stays in the list even if it is not offered. */
export function getStorefrontCurrencyOptions(current?: string) {
  return SUPPORTED_POLAR_CURRENCIES.filter(
    (currency) => currency === current || canUseStorefrontCurrency(currency)
  ).map((currency) => ({ label: currency, value: currency }));
}

/** Message key for a refused currency, or null when it failed otherwise. */
export function getStorefrontCurrencyErrorKey(error: unknown) {
  if (!(error instanceof InternalApiError)) return null;
  switch (error.code) {
    case 'storefront_currency_changed':
      return 'storefrontCurrencyErrors.changed' as const;
    case 'storefront_currency_has_prices':
      return 'storefrontCurrencyErrors.hasPrices' as const;
    case 'storefront_currency_unsupported':
      return 'storefrontCurrencyErrors.unsupported' as const;
    default:
      return null;
  }
}

export function createDefaultStorefrontSections(): InventoryStorefrontSectionPayload[] {
  return [
    {
      description: '',
      imageUrl: null,
      items: [],
      sectionType: 'featured_banners',
      sortOrder: 0,
      status: 'published',
      title: '',
    },
    {
      description: '',
      imageUrl: null,
      items: [],
      sectionType: 'product_grid',
      sortOrder: 1,
      status: 'published',
      title: '',
    },
  ];
}
