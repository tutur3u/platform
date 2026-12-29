import { Button } from '@tuturuuu/ui/button';
import { Card, CardContent } from '@tuturuuu/ui/card';
import { useTranslations } from 'next-intl';

/** The reports could not be read, or the scope is too wide to read. */
export function PeriodicReportsError({
  narrow,
  onRetry,
}: {
  narrow: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('reports-hub');
  return (
    <Card>
      <CardContent className="flex min-h-36 flex-col items-center justify-center gap-3 p-4 text-center">
        <p>{t(narrow ? 'narrow_scope' : 'load_error')}</p>
        <Button variant="outline" onClick={onRetry}>
          {t('retry')}
        </Button>
      </CardContent>
    </Card>
  );
}

/** No report matches the filters. */
export function PeriodicReportsEmpty({ onShowAll }: { onShowAll: () => void }) {
  const t = useTranslations('reports-hub');
  return (
    <Card>
      <CardContent className="flex min-h-40 flex-col items-center justify-center gap-2 p-4 text-center">
        <p className="font-medium">{t('no_periodic')}</p>
        <p className="text-muted-foreground text-sm">
          {t('no_matching_reports')}
        </p>
        <Button variant="outline" size="sm" onClick={onShowAll}>
          {t('show_all_reports')}
        </Button>
      </CardContent>
    </Card>
  );
}
