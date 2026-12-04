'use client';

import {
  type DocsFilter,
  type DocsListParams,
  parseDocsListParams,
} from '@tuturuuu/docs-core/list';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useTransition } from 'react';

const DEFAULTS: DocsListParams = {
  filter: 'all',
  sort: 'edited',
  view: 'list',
};

/** Ownership filters mean nothing where every doc is the viewer's own. */
export function docsFiltersFor(personal: boolean): readonly DocsFilter[] {
  return personal ? ['all', 'meetings'] : ['all', 'mine', 'shared', 'meetings'];
}

/** Filter, sort and layout live in the URL so a list view can be shared. */
export function useDocsListParams(personal: boolean) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const params = useMemo(() => {
    const parsed = parseDocsListParams(searchParams);
    return docsFiltersFor(personal).includes(parsed.filter)
      ? parsed
      : { ...parsed, filter: DEFAULTS.filter };
  }, [searchParams, personal]);

  const update = useCallback(
    (next: Partial<DocsListParams>) => {
      const query = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(next)) {
        if (value === DEFAULTS[key as keyof DocsListParams]) query.delete(key);
        else query.set(key, value);
      }
      const suffix = query.toString();
      startTransition(() =>
        router.replace(suffix ? `${pathname}?${suffix}` : pathname, {
          scroll: false,
        })
      );
    },
    [pathname, router, searchParams]
  );

  return { params, update, pending };
}
