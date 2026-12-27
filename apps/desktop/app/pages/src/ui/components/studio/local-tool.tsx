import { Loading } from '../loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import { type Library, type Report, STUDIO_LIMITS, type Tool } from '../../../studio/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { collectionsQuery } from '../../queries';
import type { Collection } from '../../types';
import { SettingsRow } from '../settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../single-line-select';
import { studioQuery, useStudioWrite } from './api';

export function LocalTool({ library, tool }: { library: Library; tool: Tool }) {
  const { t } = useI18n();
  const id = useId();
  const write = useStudioWrite();
  const enabled = library.enabled[tool];
  return (
    <>
      <SettingsRow label={<label htmlFor={id}>{t(`studio.${tool}Tool`)}</label>} hint={t(`studio.${tool}Hint`)}>
        <Switch id={id} checked={enabled} disabled={write.isPending}
          onCheckedChange={(next) => write.mutate({ path: 'tools', method: 'PUT', body: { revision: library.revision, tool, enabled: next } })} />
      </SettingsRow>
      {enabled && <Run key={library.revision} tool={tool} revision={library.revision} disabled={write.isPending} />}
    </>
  );
}

function Run({ tool, revision, disabled }: { tool: Tool; revision: string; disabled: boolean }) {
  const { t, collectionName, errorMessage } = useI18n();
  const collections = useQuery(collectionsQuery);
  const [collectionId, setCollectionId] = useState('');
  const id = useId();
  const selected = collections.data?.find((item) => item.id === collectionId);
  if (collections.isError) return <div role="alert" className="p-4 md:px-5 text-sm">
    <p>{errorMessage(collections.error)}</p>
    <Button type="button" variant="outline" onClick={() => void collections.refetch()}>{t('app.retry')}</Button>
  </div>;
  if (collections.isPending) return <Loading className="p-4 md:px-5" />;
  if (!collections.data.length) return <p className="p-4 md:px-5 text-sm">{t('studio.noCollections')}</p>;
  return (
    <div className="space-y-3 p-4 md:px-5">
      <Label htmlFor={id}>{t('studio.collection')}</Label>
      <Select value={selected?.id ?? ''} disabled={disabled} onValueChange={setCollectionId}>
        <SelectTrigger id={id} className="w-full"><SelectValue placeholder={t('studio.choose')} /></SelectTrigger>
        <SelectContent>
          {collections.data.map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}
        </SelectContent>
      </Select>
      <p className="text-muted-foreground text-xs">{t('studio.limit', { n: STUDIO_LIMITS.records })}</p>
      {selected && <Scan key={selected.id} collection={selected} request={{ collectionId, revision, tool }} disabled={disabled} />}
    </div>
  );
}

function Scan({ request, collection, disabled }: {
  request: { collectionId: string; revision: string; tool: Tool }; collection: Collection; disabled: boolean;
}) {
  const { t, errorMessage, fieldLabel } = useI18n();
  const client = useQueryClient();
  const scan = useMutation({
    gcTime: 0,
    mutationFn: () => api<Report>('/api/studio/scan', { method: 'POST', body: request }),
    onError: () => { void client.invalidateQueries({ queryKey: studioQuery.queryKey }); },
  });
  const busy = disabled || scan.isPending;
  const report = scan.data;
  return (
    <div className="space-y-3 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" type="button" disabled={busy} onClick={() => scan.mutate()}>
          {t('studio.run')}
        </Button>
        {report && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => scan.reset()}>{t('studio.dismiss')}</Button>}
      </div>
      {scan.isError && <p role="alert" className="text-destructive">{errorMessage(scan.error)}</p>}
      {report && <>
        <p role="status" className="text-muted-foreground">
          {t('studio.scanned', { n: report.scanned })}{report.limited && <> · {t('studio.limited')}</>}
        </p>
        {report.tool === 'duplicates' && (report.groups.length ? <ul className="divide-y">
          {report.groups.map(({ title, count }) => <li key={title} className="flex justify-between gap-3 py-2">
            <span>{title}</span><strong className="shrink-0 tabular-nums">× {count}</strong>
          </li>)}
        </ul> : <p>{t('studio.unique')}</p>)}
        {report.tool === 'completeness' && (report.gaps.length ? <ul className="divide-y">
          {report.gaps.map(({ key, field, missing }) => {
            const column = collection.fields.find((item) => item.key === key);
            return <li key={key} className="flex justify-between gap-3 py-2">
              <span>{column ? fieldLabel(collection, { ...column, label: field }) : field}</span>
              <span className="shrink-0 tabular-nums">{t('studio.missing', { n: missing })}</span>
            </li>;
          })}
        </ul> : <p>{t('studio.complete')}</p>)}
      </>}
    </div>
  );
}
