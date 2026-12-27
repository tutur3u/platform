import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DatabaseZap } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { collectionsQuery } from '../../queries';
import { ExplorerFrame } from './frame';
import type { CollectionSearch } from './search';

/** The address of a dataset that was deleted or belongs to another project. */
export function MissingCollection({ search }: { search: CollectionSearch }) {
  const { t } = useI18n();
  const { refetch } = useQuery(collectionsQuery);
  const [sure, setSure] = useState(false);
  // The dataset may be newer than the list this page has, so the list is read once more before saying so.
  useEffect(() => {
    let left = false;
    void refetch().finally(() => { if (!left) setSure(true); });
    return () => { left = true; };
  }, [refetch]);
  return (
    <ExplorerFrame tab="records" search={search} intake={false}>
      {sure && (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
          <DatabaseZap className="size-8 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1"><h2 className="font-semibold text-lg">{t('ex.missing')}</h2><p className="text-muted-foreground text-sm">{t('ex.missingHint')}</p></div>
          <Button asChild size="sm" variant="outline"><Link to="/explorer">{t('ex.allRecords')}</Link></Button>
        </div>
      )}
    </ExplorerFrame>
  );
}
