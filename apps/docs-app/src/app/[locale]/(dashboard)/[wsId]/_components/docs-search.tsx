'use client';

import { Search } from '@tuturuuu/icons';
import { Input } from '@tuturuuu/ui/input';
import debounce from 'lodash/debounce';
import { useSearchParams } from 'next/navigation';
import { usePathname, useRouter } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, useTransition } from 'react';

/** Name search for the docs list; the server page filters by `?search=`. */
export function DocsSearch() {
  const t = useTranslations('docs-markdown');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(searchParams.get('search') ?? '');
  const [isPending, startTransition] = useTransition();

  const navigate = useMemo(
    () =>
      debounce((query: string) => {
        const params = new URLSearchParams(searchParams.toString());
        if (query.trim()) params.set('search', query.trim());
        else params.delete('search');
        const suffix = params.toString();
        startTransition(() => {
          router.replace(suffix ? `${pathname}?${suffix}` : pathname, {
            scroll: false,
          });
        });
      }, 300),
    [pathname, router, searchParams]
  );

  // A pending search must not navigate back to the list after leaving it.
  useEffect(() => () => navigate.cancel(), [navigate]);

  return (
    <div className="relative w-full sm:max-w-xs">
      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={value}
        placeholder={t('search_placeholder')}
        aria-label={t('search_placeholder')}
        aria-busy={isPending}
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        className="pl-9"
        onChange={(event) => {
          setValue(event.target.value);
          navigate(event.target.value);
        }}
      />
    </div>
  );
}
