'use client';

import type { ComponentProps } from 'react';
import { useLocale } from 'use-intl';
import Link from '../next/link';
import {
  redirect as rawRedirect,
  usePathname as useRawPathname,
  useRouter as useRawRouter,
} from '../next/navigation';

import { withAppBase } from '../start/base-path';
import { localize, localizedPath, unprefixedPath } from './satellite-locales';

// Client-only navigation for `@tuturuuu/satellite/i18n`. Locale data lives in
// `satellite-locales`; bridged apps import through `satellite-i18n`.
export {
  defaultLocale,
  type Locale,
  localize,
  routing,
  supportedLocales,
} from './satellite-locales';

export function LocalizedLink({
  href,
  locale,
  replace,
  scroll,
  prefetch,
  ...props
}: ComponentProps<typeof Link>) {
  const currentLocale = useLocale();
  const target =
    typeof href === 'string'
      ? localizedPath(
          href,
          typeof locale === 'string' ? locale : currentLocale,
          currentLocale
        )
      : null;
  // The proxy switches the locale cookie only for a document request.
  if (target?.switchesLocale)
    return <a {...props} href={withAppBase(target.path)} />;
  return (
    <Link
      {...props}
      href={target?.path ?? href}
      prefetch={prefetch}
      replace={replace}
      scroll={scroll}
    />
  );
}

export { LocalizedLink as Link };
export function usePathname() {
  return unprefixedPath(useRawPathname());
}
type NavigateOptions = { locale?: string; scroll?: boolean };
export function useRouter() {
  const router = useRawRouter();
  const locale = useLocale();
  const navigate =
    (method: 'push' | 'replace') =>
    (href: string, options?: NavigateOptions) => {
      const target = localizedPath(href, options?.locale ?? locale, locale);
      if (target?.switchesLocale) {
        const url = withAppBase(target.path);
        if (method === 'push') window.location.assign(url);
        else window.location.replace(url);
        return;
      }
      router[method](target?.path ?? href, options);
    };
  return { ...router, push: navigate('push'), replace: navigate('replace') };
}
export function redirect({
  href,
  locale,
}: {
  href: string;
  locale: string;
}): never {
  return rawRedirect(localize(href, locale));
}
