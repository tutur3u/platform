import en from '../../../../../messages/en.json';
import vi from '../../../../../messages/vi.json';
import type { ServicesLocale } from './copy';

// Edit the suite wording in servicesHub.suite in Web's two catalogs.
// Marketing derives both languages via messages:sync.
export const hubCopy = { en: en.servicesHub, vi: vi.servicesHub };

export interface ProjectMedia {
  cover: string;
  logo: string;
  wideLogo?: boolean;
}

export const featuredProjectMedia: Partial<Record<string, ProjectMedia>> = {
  richfield: {
    cover: '/media/services/projects/richfield-cover.webp',
    logo: '/media/services/projects/richfield-logo.png',
  },
  edufest: {
    cover: '/media/services/projects/edufest-cover.webp',
    logo: '/media/services/projects/edufest-logo.png',
  },
  easy: {
    cover: '/media/services/projects/easy-cover.webp',
    logo: '/media/services/projects/easy-logo.png',
    wideLogo: true,
  },
  kyrian: {
    cover: '/media/services/projects/kyrian-cover.webp',
    logo: '/media/services/projects/kyrian-logo.svg',
  },
  cand: {
    cover: '/media/services/projects/cand-cover.webp',
    logo: '/media/services/projects/cand-logo.png',
  },
  braun: {
    cover: '/media/services/projects/braun-cover.webp',
    logo: '/media/services/projects/braun-logo.png',
  },
};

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

export type Product = (typeof products)[number];

export const productAccent: Record<Product, string> = {
  tasks: 'green',
  calendar: 'blue',
  chat: 'teal',
  meet: 'purple',
  documents: 'orange',
  drive: 'yellow',
  mail: 'red',
  forms: 'purple',
  finance: 'pink',
  crm: 'blue',
  inventory: 'green',
  ai: 'purple',
  lms: 'orange',
  qr: 'blue',
  storefront: 'teal',
  workflows: 'teal',
};

const officialLabels = en['marketing-nav'].products;

/**
 * Every Tuturuuu One product chip keeps its official product name across
 * locales instead of translating brand names on `/vi/services`.
 */
export function productLabel(slug: Product) {
  return officialLabels[slug].label;
}
