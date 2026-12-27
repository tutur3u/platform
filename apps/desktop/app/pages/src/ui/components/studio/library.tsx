import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { Library } from '../../../studio/types';
import { useI18n } from '../../i18n';
import { ErrorState } from '../error-state';
import { Loading } from '../loading';
import { studioQuery } from './api';

/** Shows what needs the saved memories, skills and plugins, or why they could not be read. */
export function WithLibrary({ children }: { children: (library: Library, retry?: () => void) => ReactNode }) {
  const { t, errorMessage } = useI18n();
  const query = useQuery(studioQuery);
  const retry = () => void query.refetch();
  if (query.isLoadingError) return <ErrorState error={query.error} onRetry={retry} />;
  if (!query.data) return <Loading />;
  return <>
    {query.isRefetchError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      {errorMessage(query.error)}
      <Button type="button" variant="outline" size="sm" onClick={retry}>{t('app.retry')}</Button>
    </div>}
    {children(query.data, query.isRefetchError ? retry : undefined)}
  </>;
}

export { showPart } from '../settings-section';
