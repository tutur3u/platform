'use client';

import { useSearchParams } from '@tuturuuu/start-bridge/next/navigation';
import { useCallback, useMemo, useTransition } from 'react';
import { usePathname, useRouter } from '@/i18n/routing';
import {
  type DocsListParams,
  parseDocsListParams,
} from '../_lib/document-list-view';

const DEFAULTS: DocsListParams = {
  filter: 'all',
  sort: 'edited',
  view: 'list',
};

/** Filter, sort and layout live in the URL so a list view can be shared. */
export function useDocsListParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const params = useMemo(
    () => parseDocsListParams(searchParams),
    [searchParams]
  );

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
