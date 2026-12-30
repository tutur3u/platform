import { matchesSearchQuery } from '../../ui';
import type {
  SupportedCurrencyOption,
  WalletIconOption,
  WalletImageCategory,
  WalletImageOption,
} from './walletTypes';

/** Exact 30 supported currencies matching Flutter `supported_currencies.dart`. */
export const SUPPORTED_CURRENCIES: readonly SupportedCurrencyOption[] = [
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
];

export function isSupportedCurrencyCode(code: string): boolean {
  const normalized = code.trim().toUpperCase();
  return SUPPORTED_CURRENCIES.some((item) => item.code === normalized);
}

export function getSupportedCurrency(
  code: string
): SupportedCurrencyOption | null {
  const normalized = code.trim().toUpperCase();
  return SUPPORTED_CURRENCIES.find((item) => item.code === normalized) ?? null;
}

export function filterSupportedCurrencies(
  query: string
): readonly SupportedCurrencyOption[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return SUPPORTED_CURRENCIES;
  return SUPPORTED_CURRENCIES.filter((item) =>
    matchesSearchQuery([item.code, item.name], trimmed)
  );
}

function makeImages(
  category: WalletImageCategory,
  entries: readonly (readonly [string, string])[]
): readonly WalletImageOption[] {
  return entries.map(([id, name]) => ({
    id,
    name,
    category,
    imageSrc: `${category}/${id}`,
  }));
}

/** Exact bank images matching Flutter `wallet_images.dart`. */
export const WALLET_BANK_IMAGES: readonly WalletImageOption[] = makeImages(
  'bank',
  [
    ['abbank', 'ABBank'],
    ['acb', 'ACB'],
    ['anz', 'ANZ'],
    ['argibank', 'Agribank'],
    ['bac-a-bank', 'Bac A Bank'],
    ['bangkok-bank', 'Bangkok Bank'],
    ['bank-of-china', 'Bank of China'],
    ['baoviet-bank', 'BaoViet Bank'],
    ['bidc', 'BIDC'],
    ['bidv', 'BIDV'],
    ['cake-by-vpbank', 'Cake by VPBank'],
    ['cathay-bank', 'Cathay Bank'],
    ['cb', 'CB'],
    ['chase-bank', 'Chase Bank'],
    ['cimb', 'CIMB'],
    ['citibank', 'Citibank'],
    ['commonwealth-bank', 'Commonwealth Bank'],
    ['deutsche-bank', 'Deutsche Bank'],
    ['donga-bank', 'DongA Bank'],
    ['dsb', 'DSB'],
    ['eximbank', 'Eximbank'],
    ['gpbank', 'GPBank'],
    ['hdbank', 'HDBank'],
    ['hong-leong-bank', 'Hong Leong Bank'],
    ['hsbc', 'HSBC'],
    ['industrial-bank-of-korea', 'Industrial Bank of Korea'],
    ['ivb', 'IVB'],
    ['kb', 'KB'],
    ['keb-hana-bank', 'KEB Hana Bank'],
    ['kienlong-bank', 'Kienlong Bank'],
    ['lienviet-postbank', 'LienViet PostBank'],
    ['maybank', 'Maybank'],
    ['mb-bank', 'MB Bank'],
    ['mega-international-commercial-bank', 'Mega Bank'],
    ['mizuho', 'Mizuho'],
    ['msb', 'MSB'],
    ['nam-a-bank', 'Nam A Bank'],
    ['napas', 'NAPAS'],
    ['ncb', 'NCB'],
    ['ocb', 'OCB'],
    ['ocean-bank', 'Ocean Bank'],
    ['pg-bank', 'PG Bank'],
    ['public-bank', 'Public Bank'],
    ['pvcom-bank', 'PVcomBank'],
    ['scb', 'SCB'],
    ['scotiabank', 'Scotiabank'],
    ['sea-bank', 'SeABank'],
    ['shb', 'SHB'],
    ['shinhan-bank', 'Shinhan Bank'],
    ['smfg', 'SMFG'],
    ['standard-chartered', 'Standard Chartered'],
    ['techcombank', 'Techcombank'],
    ['timo', 'Timo'],
    ['tpbank', 'TPBank'],
    ['tyme', 'Tyme'],
    ['tymebank', 'TymeBank'],
    ['ubsp', 'UBSP'],
    ['vib', 'VIB'],
    ['viet-a-bank', 'VietABank'],
    ['viet-capital-bank', 'Viet Capital Bank'],
    ['vietcombank', 'Vietcombank'],
    ['vietinbank', 'VietinBank'],
    ['vpbank', 'VPBank'],
    ['woori-bank', 'Woori Bank'],
  ]
);

/** Exact mobile wallet images matching Flutter `wallet_images.dart`. */
export const WALLET_MOBILE_IMAGES: readonly WalletImageOption[] = makeImages(
  'mobile',
  [
    ['apota', 'Apota'],
    ['baokim', 'BaoKim'],
    ['ecpay', 'ECPay'],
    ['grabpay-by-moca', 'GrabPay by Moca'],
    ['moca', 'Moca'],
    ['momo', 'MoMo'],
    ['nextpay', 'NextPay'],
    ['ngan-luong', 'Ngan Luong'],
    ['payme', 'PayMe'],
    ['payoo', 'Payoo'],
    ['shopeepay', 'ShopeePay'],
    ['truemoney', 'TrueMoney'],
    ['viettel-money', 'Viettel Money'],
    ['viettel-pay', 'ViettelPay'],
    ['vimo', 'Vimo'],
    ['vinid', 'VinID'],
    ['vnpay', 'VNPay'],
    ['vnpay-money', 'VNPay Money'],
    ['vtcpay', 'VTCPay'],
    ['zalopay', 'ZaloPay'],
  ]
);

export const WALLET_IMAGE_OPTIONS: readonly WalletImageOption[] = [
  ...WALLET_BANK_IMAGES,
  ...WALLET_MOBILE_IMAGES,
];

export function findWalletImageBySrc(
  imageSrc: string | null | undefined
): WalletImageOption | null {
  if (!imageSrc) return null;
  const trimmed = imageSrc.trim();
  if (trimmed.length === 0) return null;
  return WALLET_IMAGE_OPTIONS.find((item) => item.imageSrc === trimmed) ?? null;
}

export function filterWalletImages(
  source: readonly WalletImageOption[],
  query: string
): readonly WalletImageOption[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return source;
  return source.filter((item) =>
    matchesSearchQuery([item.name, item.id], trimmed)
  );
}

/**
 * Curated wallet icons storing exact PostgreSQL `public.platform_icon` enum
 * names (`key`) mapped to Ionicons glyphs (`iconName`) for React Native display.
 */
export const WALLET_ICON_OPTIONS: readonly WalletIconOption[] = [
  { key: 'Wallet', iconName: 'wallet-outline', label: 'Wallet' },
  { key: 'CreditCard', iconName: 'card-outline', label: 'Card' },
  { key: 'Banknote', iconName: 'cash-outline', label: 'Cash' },
  { key: 'Landmark', iconName: 'business-outline', label: 'Bank' },
  { key: 'Briefcase', iconName: 'briefcase-outline', label: 'Business' },
  { key: 'House', iconName: 'home-outline', label: 'Home' },
  { key: 'ShoppingCart', iconName: 'cart-outline', label: 'Shopping' },
  { key: 'Plane', iconName: 'airplane-outline', label: 'Travel' },
  { key: 'Car', iconName: 'car-outline', label: 'Transport' },
  { key: 'Utensils', iconName: 'restaurant-outline', label: 'Dining' },
  { key: 'GraduationCap', iconName: 'school-outline', label: 'Education' },
  { key: 'HeartPulse', iconName: 'medical-outline', label: 'Health' },
  { key: 'Gift', iconName: 'gift-outline', label: 'Gift' },
  { key: 'TrendingUp', iconName: 'trending-up-outline', label: 'Savings' },
  {
    key: 'ShieldCheck',
    iconName: 'shield-checkmark-outline',
    label: 'Reserve',
  },
  { key: 'Smartphone', iconName: 'phone-portrait-outline', label: 'Mobile' },
];

export function filterWalletIcons(query: string): readonly WalletIconOption[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return WALLET_ICON_OPTIONS;
  return WALLET_ICON_OPTIONS.filter((item) =>
    matchesSearchQuery([item.label, item.key], trimmed)
  );
}

export function resolveWalletIconOption(
  icon: string | null | undefined
): WalletIconOption | null {
  if (!icon) return null;
  return WALLET_ICON_OPTIONS.find((item) => item.key === icon) ?? null;
}
