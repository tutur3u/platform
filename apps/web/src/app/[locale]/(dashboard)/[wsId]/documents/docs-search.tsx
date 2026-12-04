'use client';

import { Search } from '@tuturuuu/icons';
import { Input } from '@tuturuuu/ui/input';
import debounce from 'lodash/debounce';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';

/** Name search for the docs list; the list reads `?search=` from the URL. */
export function DocsSearch() {
  const t = useTranslations('docs-markdown');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(searchParams.get('search') ?? '');
  const [isPending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement | null>(null);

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

  // "/" jumps to search from anywhere on the list that is not a text field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="relative w-full lg:w-72 lg:shrink-0">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        type="search"
        aria-keyshortcuts="/"
        value={value}
        placeholder={t('search_placeholder')}
        aria-label={t('search_placeholder')}
        aria-busy={isPending}
        // oxlint-disable-next-line shadcn/no-restyle -- room for the leading search icon
        className="pl-9"
        onChange={(event) => {
          setValue(event.target.value);
          navigate(event.target.value);
        }}
      />
    </div>
  );
}
