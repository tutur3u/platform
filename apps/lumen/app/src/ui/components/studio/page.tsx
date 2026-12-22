import { Loading } from '../loading';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Brain, Moon, Puzzle } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useI18n } from '../../i18n';
import { ErrorState } from '../error-state';
import { studioQuery } from './api';
import { Entries } from './entries';
import { LocalTool } from './local-tool';

const sections = { memory: Brain, skill: BookOpen, plugins: Puzzle, dreaming: Moon } as const;

export function StudioPage() {
  const { t, errorMessage } = useI18n();
  const query = useQuery(studioQuery);
  const retry = () => void query.refetch();
  if (query.isLoadingError) return <ErrorState error={query.error} onRetry={retry} />;
  const library = query.data;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 md:px-10 md:py-10">
      <h1 className="font-semibold text-2xl tracking-tight">{t('studio.title')}</h1>
      {query.isRefetchError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {errorMessage(query.error)}
          <Button type="button" variant="outline" size="sm" onClick={retry}>{t('app.retry')}</Button>
        </div>
      )}
      {!library ? <Loading /> : (
        <Tabs defaultValue="memory" className="gap-5">
          <TabsList aria-label={t('studio.title')} className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4">
            {(Object.keys(sections) as (keyof typeof sections)[]).map((key) => {
              const Icon = sections[key];
              return <TabsTrigger key={key} value={key} className="min-h-9 whitespace-normal">
                <Icon aria-hidden="true" />{t(`studio.${key}`)}
              </TabsTrigger>;
            })}
          </TabsList>
          {(['memory', 'skill'] as const).map((kind) => (
            <TabsContent value={kind} key={kind}>
              <Entries kind={kind} library={library} retry={query.isRefetchError ? retry : undefined} />
            </TabsContent>
          ))}
          <TabsContent value="plugins" className="space-y-5">
            <p className="text-muted-foreground text-sm">{t('studio.local')}</p>
            <LocalTool library={library} tool="duplicates" />
            <LocalTool library={library} tool="completeness" />
          </TabsContent>
          <TabsContent value="dreaming">
            <LocalTool library={library} tool="dreaming" />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
