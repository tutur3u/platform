import en from '../../../../../messages/en.json';
import vi from '../../../../../messages/vi.json';
import type { ServicesLocale } from './copy';

// Edit the suite wording in servicesHub.suite in Web's two catalogs.
// Marketing derives both languages via messages:sync.
export const hubCopy = { en: en.servicesHub, vi: vi.servicesHub };

export function projectsFor(locale: ServicesLocale) {
  return [
    ['richfield', 'Richfield Group', 'https://richfieldgroup.com.vn'],
    ['edufest', 'IEEAI EduFest', 'https://showcase.ieeai.net/edufest'],
    ['easy', 'Easy Nha Trang', 'https://easynhatrang.com'],
    ['kyrian', 'To Be Kyrian', 'https://tobekyrian.com'],
    [
      'cand',
      hubCopy[locale].candTitle,
      'https://80nam.thammuu.cand.nova.ai.vn',
    ],
    ['braun', 'Kendra Braun', 'https://kendrabraun.com'],
    ['yoola', 'Yol Yoola', 'https://yolyoola.space'],
    ['exocorpse', 'Exocorpse', 'https://exocorpse.net'],
    ['chunli', 'Chunli', 'https://chunli.space'],
    ['guyser', "Bao's Portfolio", 'https://theguyser.com'],
    ['itwaru', 'Yashoda Itwaru', 'https://yashodauitwaru.com'],
  ] as const;
}

export const products = [
  'tasks',
  'calendar',
  'chat',
  'meet',
  'documents',
  'drive',
  'mail',
  'forms',
  'finance',
  'crm',
  'inventory',
  'ai',
  'lms',
  'qr',
  'storefront',
  'workflows',
] as const;

type Product = (typeof products)[number];
const labels = {
  en: en['marketing-nav'].products,
  vi: vi['marketing-nav'].products,
};

// The shared menu uses the same name in both languages for four products.
// Give those names context on the hub without changing the global menu.
export function productLabel(locale: ServicesLocale, slug: Product) {
  const label = labels[locale][slug].label;
  const formats: Partial<Record<Product, string>> =
    hubCopy[locale].productLabels;
  return formats[slug]?.replace('{label}', label) ?? label;
}
