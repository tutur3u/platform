import { createNavigation } from 'next-intl/navigation';
import { defineRouting } from 'next-intl/routing';
import {
  defaultLocale,
  satelliteLocalePrefix,
  supportedLocales,
} from './locales';

export { defaultLocale, type Locale, supportedLocales } from './locales';

export const routing = defineRouting({
  // A list of all locales that are supported
  locales: supportedLocales,
  // Used when no locale matches
  defaultLocale,
  localePrefix: satelliteLocalePrefix,
  // The middleware would build a Link header from X-Forwarded-Host.
  alternateLinks: false,
});

// Lightweight wrappers around Next.js' navigation APIs
// that will consider the routing configuration
export const { Link, redirect, usePathname, useRouter } =
  createNavigation(routing);
