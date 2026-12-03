'use client';

import type { MeetSearchGrounding } from '@tuturuuu/internal-api/meet-call';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { GoogleSearchSuggestions } from './google-search-suggestions';

export function PrivateSearchSources({
  children,
  grounding,
}: {
  children: ReactNode;
  grounding: MeetSearchGrounding;
}) {
  const t = useTranslations('meet.call');
  const [available, setAvailable] = useState<boolean | null>(null);

  return (
    <div className="space-y-1">
      {available ? (
        <>
          {children}
          <section
            aria-label={t('assistant_search_sources')}
            className="flex flex-wrap gap-1"
          >
            {grounding.sources.map(({ url, title }) => (
              <Button
                asChild
                className="max-w-full"
                key={url}
                size="sm"
                variant="outline"
              >
                <a href={url} rel="noopener noreferrer" target="_blank">
                  <span className="truncate">
                    {title || new URL(url).hostname}
                  </span>
                </a>
              </Button>
            ))}
          </section>
        </>
      ) : available === false ? (
        <p>{t('assistant_search_grounding_unavailable')}</p>
      ) : null}
      <GoogleSearchSuggestions
        label={t('assistant_search_suggestions')}
        markup={grounding.renderedContent}
        onReady={setAvailable}
      />
    </div>
  );
}
