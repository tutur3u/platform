import { siteConfig } from '@/constants/configs';

/** Canonical and language links for a `/design` page. */
export function getDesignAlternates(locale: string, path = '') {
  const url = (language: 'en' | 'vi') =>
    `${siteConfig.url}/${language}/design${path}`;

  return {
    canonical: url(locale === 'vi' ? 'vi' : 'en'),
    languages: { en: url('en'), vi: url('vi'), 'x-default': url('en') },
  };
}
