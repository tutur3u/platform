import { Loading } from '../loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import { type Library, type Report, STUDIO_LIMITS, type Tool } from '../../../studio/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { useInvalidateLinks } from '../../learning-api';
import { collectionsQuery } from '../../queries';
import type { Collection } from '../../types';
import { SettingsRow, SettingsSection } from '../settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../single-line-select';
import { studioQuery, useStudioWrite } from './api';

export function LocalTool({ library, tool }: { library: Library; tool: Tool }) {
  const { t } = useI18n();
  const id = useId();
  const write = useStudioWrite();
  const enabled = library.enabled[tool];
  return (
    <SettingsSection id={id} title={t(`studio.${tool}Tool`)} description={t(`studio.${tool}Hint`)}>
      <SettingsRow label={<label htmlFor={id + '-enable'}>{t('studio.enable')}</label>}>
        <Switch id={id + '-enable'} checked={enabled} disabled={write.isPending}
          onCheckedChange={(next) => write.mutate({ path: 'tools', method: 'PUT', body: { revision: library.revision, tool, enabled: next } })} />
      </SettingsRow>
      {enabled && <Run key={library.revision} tool={tool} revision={library.revision} disabled={write.isPending} />}
    </SettingsSection>
  );
}

function Run({ tool, revision, disabled }: { tool: Tool; revision: string; disabled: boolean }) {
  const { t, collectionName, errorMessage } = useI18n();
  const collections = useQuery(collectionsQuery);
  const [collectionId, setCollectionId] = useState('');
  const id = useId();
  const selected = collections.data?.find((item) => item.id === collectionId);
  if (collections.isError) return <div role="alert" className="p-4 text-sm">
    <p>{errorMessage(collections.error)}</p>
    <Button type="button" variant="outline" onClick={() => void collections.refetch()}>{t('app.retry')}</Button>
  </div>;
  if (collections.isPending) return <Loading className="p-4" />;
  if (!collections.data.length) return <p className="p-4 text-sm">{t('studio.noCollections')}</p>;
  return (
    <div className="space-y-3 p-4">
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
  const invalidate = useInvalidateLinks();
  const [hidden, setHidden] = useState<string[]>([]);
  const scan = useMutation({
    gcTime: 0,
    mutationFn: () => api<Report>('/api/studio/scan', { method: 'POST', body: request }),
    onSuccess: () => setHidden([]),
    onError: () => { void client.invalidateQueries({ queryKey: studioQuery.queryKey }); },
  });
  const hide = (id: string) => setHidden((ids) => [...ids, id]);
  const approve = useMutation({
    gcTime: 0,
    mutationFn: (proposal: { id: string; expires: number }) =>
      api('/api/studio/approve', { method: 'POST', body: { ...request, ...proposal } }),
    onSuccess: (_, proposal) => {
      hide(proposal.id);
      toast.success(t('studio.linked'));
      void invalidate();
    },
    onError: () => {
      scan.reset();
      void client.invalidateQueries({ queryKey: studioQuery.queryKey });
    },
  });
  const busy = disabled || scan.isPending || approve.isPending;
  const report = scan.data;
  return (
    <div className="space-y-3 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" type="button" disabled={busy} onClick={() => { approve.reset(); scan.mutate(); }}>
          {t(scan.isPending ? 'app.loading' : 'studio.run')}
        </Button>
        {report && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => scan.reset()}>{t('studio.dismiss')}</Button>}
      </div>
      {(scan.isError || approve.isError) && <p role="alert" className="text-destructive">{errorMessage(scan.error ?? approve.error)}</p>}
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
        {report.tool === 'dreaming' && <>
          {!report.proposals.some((item) => !hidden.includes(item.id)) ? <p>{t('studio.noLinks')}</p> :
            <ul className="divide-y">
              {report.proposals.filter((item) => !hidden.includes(item.id)).map((item) => (
                <li key={item.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    <span>{item.left}</span><Link2 className="size-4" aria-hidden="true" /><span>{item.right}</span>
                  </div>
                  <p className="text-muted-foreground">{t('studio.common', { words: item.common.join(', ') })}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" disabled={busy} onClick={() => approve.mutate({ id: item.id, expires: report.expires })}>
                      {t('studio.link')}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => hide(item.id)}>{t('studio.skip')}</Button>
                  </div>
                </li>
              ))}
            </ul>}
        </>}
      </>}
    </div>
  );
}
