'use client';

import { AlertCircle, ChevronLeft } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

export function DocumentNotFound({ wsId }: { wsId: string }) {
  const t = useTranslations('docs-markdown');

  return (
    <div className="flex h-screen flex-col items-center justify-center gap-4 px-4">
      <div className="rounded-full bg-destructive/10 p-4">
        <AlertCircle className="h-8 w-8 text-destructive" />
      </div>
      <div className="text-center">
        <h2 className="mb-2 font-semibold text-lg">{t('not_found_title')}</h2>
        <p className="mb-4 text-muted-foreground text-sm">
          {t('not_found_description')}
        </p>
        <Button variant="outline" asChild>
          <Link href={`/${wsId}/documents`}>
            <ChevronLeft className="h-4 w-4" />
            {t('back_to_docs')}
          </Link>
        </Button>
      </div>
    </div>
  );
}
