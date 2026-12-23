import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { catalogQuery, useRefreshCatalog } from '../model-catalog-api';

/** A list that is on this computer comes at once, so only a longer wait is worth a word. */
const WAIT_MS = 400;

/** Says why no models of a cloud provider are listed yet. Shows nothing once there is a list. */
export function CatalogEmpty({ busy = false, retry = false, className }: { busy?: boolean; retry?: boolean; className?: string }) {
  const { t } = useI18n();
  const { data, isFetching } = useQuery(catalogQuery);
  const refresh = useRefreshCatalog();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  if (data?.models.length || (!data && isFetching && !waited)) return null;
  const working = isFetching || busy || refresh.isPending;
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2 text-muted-foreground', className)}>
      <p role="status" className="min-w-0 flex-1 basis-48">{t(working ? 'catalog.fetching' : 'catalog.none')}</p>
      {retry && (
        <Button type="button" variant="outline" size="sm" onClick={() => refresh.mutate()} disabled={working} aria-label={t('catalog.refresh')}>
          <RefreshCw className={working ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" />{t('app.refresh')}
        </Button>
      )}
    </div>
  );
}
