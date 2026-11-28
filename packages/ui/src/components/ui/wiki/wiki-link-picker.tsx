'use client';

import { useQuery } from '@tanstack/react-query';
import { FileText } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../command';

export interface WikiLinkCandidate {
  path: string;
  title: string;
  /** Set for pages in another space; inserted as `space:path`. */
  space?: string;
}

export type WikiLinkSearch = (query: string) => Promise<WikiLinkCandidate[]>;

export function WikiLinkPicker({
  open,
  query,
  onQueryChange,
  onOpenChange,
  onPick,
  searchPages,
}: {
  open: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onOpenChange: (open: boolean) => void;
  onPick: (candidate: WikiLinkCandidate) => void;
  searchPages: WikiLinkSearch;
}) {
  const t = useTranslations('wiki.editor.link_picker');
  const trimmed = query.trim();
  const results = useQuery({
    queryKey: ['wiki-link-picker', trimmed],
    queryFn: () => searchPages(trimmed),
    enabled: open,
    staleTime: 30_000,
  });

  return (
    <CommandDialog
      commandProps={{ shouldFilter: false }}
      description={t('description')}
      onOpenChange={onOpenChange}
      open={open}
      title={t('title')}
    >
      <CommandInput
        onValueChange={onQueryChange}
        placeholder={t('placeholder')}
        value={query}
      />
      <CommandList>
        {results.isError ? (
          <p
            className="px-3 py-6 text-center text-destructive text-sm"
            role="alert"
          >
            {t('error')}
          </p>
        ) : results.isPending ? (
          <p className="sr-only" role="status">
            {t('searching')}
          </p>
        ) : (
          <CommandEmpty>{t('empty')}</CommandEmpty>
        )}
        {results.data && results.data.length > 0 && (
          <CommandGroup heading={t('pages')}>
            {results.data.map((candidate) => {
              const target = candidate.space
                ? `${candidate.space}:${candidate.path}`
                : candidate.path;
              return (
                <CommandItem
                  key={target}
                  onSelect={() => onPick(candidate)}
                  value={target}
                >
                  <FileText aria-hidden />
                  <span className="truncate">{candidate.title}</span>
                  <span className="ms-auto truncate text-muted-foreground text-xs">
                    {target}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
