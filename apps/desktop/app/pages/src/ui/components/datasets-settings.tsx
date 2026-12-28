import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowUpRight, Brain, Ellipsis, History, Layers, Pencil, Plus, Rows3, Search, Shapes, Trash2 } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useId, useState } from 'react';
import { isDefaultCollection } from '../../domain/templates';
import { api } from '../api';
import { useI18n } from '../i18n';
import { learningSettingsQuery } from '../learning-api';
import { foldSearch } from '../lib/settings-search';
import { useMindChanged } from '../mind-api';
import { collectionsQuery } from '../queries';
import type { Collection } from '../types';
import { CollectionIconPicker } from './collection-icon-picker';
import { DatasetDialog } from './dataset-dialog';
import { useDates } from './date-text';
import { ErrorState } from './error-state';
import { useGuide } from './guide-provider';
import { Fact, Facts, IconButton } from './icon-fact';
import { Loading } from './loading';
import { SettingsSection } from './settings-section';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';
import { settles } from '../lib/list-motion';

/** Shorter lists are read faster than searched. */
const FEW = 8;
const PURPOSE = {
  'default-notes': 'datasets.for.notes', 'default-tasks': 'datasets.for.tasks', 'default-contacts': 'datasets.for.contacts',
  'default-events': 'datasets.for.events', 'default-transactions': 'datasets.for.transactions',
} as const;
const own = (item: Collection) => item.kind === 'dataset' && !isDefaultCollection(item.id);

/** What each dataset is for and how it is set up. Its records are in Explorer. */
export function DatasetsSettings() {
  const { t, collectionName } = useI18n();
  const id = useId();
  const collections = useQuery(collectionsQuery);
  const changes = useQuery({
    queryKey: ['collections', 'changes'], queryFn: ({ signal }) => api<Record<string, number>>('/api/collections/changes', { signal }), staleTime: 0,
  });
  const learning = useQuery(learningSettingsQuery).data;
  const guide = useGuide();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Collection>();
  const [deleting, setDeleting] = useState<Collection>();
  const [query, setQuery] = useState('');
  if (collections.isLoadingError) return <ErrorState error={collections.error} onRetry={() => void collections.refetch()} />;
  if (!collections.data) return <Loading />;
  const mine = collections.data.filter(own);
  const needle = mine.length > FEW ? foldSearch(query) : '';
  const shown = needle ? mine.filter((item) => foldSearch(item.name).includes(needle)) : mine;
  const row = (item: Collection) => <Row key={item.id} item={item} changed={changes.data?.[item.id]}
    learns={learning !== undefined && learning.mode !== 'off' && learning.collectionId === item.id}
    onEdit={own(item) ? () => setEditing(item) : undefined} onDelete={own(item) ? () => setDeleting(item) : undefined} />;
  const add = <Button id={id} size="sm" onClick={() => setCreating(true)}><Plus aria-hidden="true" />{t('nav.newDataset')}</Button>;
  return <>
    <SettingsSection id="datasets-own" title={t('datasets.own')} action={mine.length > 0 && add}>
      {mine.length > FEW && <div className="p-4 md:px-5"><div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={query} placeholder={t('app.find')} aria-label={t('datasets.search')} autoComplete="off"
          className="h-9 pl-9" onChange={(event) => setQuery(event.target.value)} />
      </div></div>}
      {!mine.length ? <div className="grid justify-items-center gap-3 p-6 text-center text-sm">
        <p className="max-w-md text-muted-foreground">{t('datasets.empty')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {add}
          <Button size="sm" variant="outline" onClick={() => guide.setup(true)}><Shapes aria-hidden="true" />{t('datasets.example')}</Button>
        </div>
      </div> : shown.length ? <ul ref={settles} className="model-rows">{shown.map(row)}</ul>
        : <p role="status" className="p-4 text-center text-muted-foreground text-sm md:px-5">{t('studio.noMatch')}</p>}
    </SettingsSection>
    <SettingsSection id="datasets-built-in" title={t('datasets.builtIn')} description={t('datasets.builtInHint')} action={
      mine.length > 0 && <Button size="sm" variant="outline" onClick={() => guide.setup(true)}><Shapes aria-hidden="true" />{t('datasets.example')}</Button>
    }>
      <ul ref={settles} className="model-rows">{collections.data.filter((item) => !own(item)).map(row)}</ul>
    </SettingsSection>
    {editing && <DatasetDialog collection={editing} open onOpenChange={(open) => { if (!open) setEditing(undefined); }} />}
    <DatasetDialog open={creating} onOpenChange={setCreating} />
    {deleting && <DeleteDataset collection={deleting} name={collectionName(deleting)} close={() => setDeleting(undefined)} />}
  </>;
}

function Row({ item, changed, learns, onEdit, onDelete }: {
  item: Collection; changed?: number; learns: boolean; onEdit?: () => void; onDelete?: () => void;
}) {
  const { t, language, collectionName, fieldLabel } = useI18n();
  const dates = useDates();
  const navigate = useNavigate();
  const name = collectionName(item);
  const count = new Intl.NumberFormat(language).format(item.count);
  const fields = item.fields.map((field) => fieldLabel(item, field));
  const purpose = PURPOSE[item.id as keyof typeof PURPOSE];
  const about = purpose ? t(purpose) : fields.join(' · ');
  return (
    <li className="model-row dataset-row">
      <div className="flex min-w-0 items-center gap-3">
        <div className="shrink-0"><CollectionIconPicker collection={item} /></div>
        <div className="min-w-0 text-sm">
          <p className="truncate font-medium" title={name}>{name}</p>
          <p className="truncate text-muted-foreground" title={about}>{about}</p>
        </div>
      </div>
      <Facts label={name}>
        <Fact first icon={Rows3} text={count} tip={t('datasets.records', { n: count })} />
        <Fact icon={Layers} text={String(fields.length)} tip={t('datasets.fields', { n: fields.length, fields: fields.join(', ') })} />
        {learns && <Fact icon={Brain} tip={t('datasets.learns')} />}
        <Fact icon={History} text={changed ? dates.exact(changed) : t('datasets.unchanged')} tip={changed ? t('datasets.changed', { date: dates.full(changed, 'minutes') }) : t('datasets.unchangedTip')} />
      </Facts>
      <div className="model-row-actions">
        <IconButton label={t('datasets.open', { name })} icon={ArrowUpRight}
          onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: item.id }, search: {} })} />
        {onEdit && onDelete ? <DropdownMenu>
          <DropdownMenuTrigger asChild><IconButton label={t('datasets.more', { name })} icon={Ellipsis} /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />{t('dataset.editTitle')}</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true" />{t('records.deleteCollection')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu> : <span aria-hidden="true" className="size-8" />}
      </div>
    </li>
  );
}

function DeleteDataset({ collection, name, close }: { collection: Collection; name: string; close: () => void }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const changed = useMindChanged();
  const remove = useMutation({
    mutationFn: () => api(`/api/collections/${collection.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success(t('dataset.deleted', { name }));
      close();
      await Promise.all([changed(), ...['collections', 'learning', 'graph'].map((key) => client.invalidateQueries({ queryKey: [key] }))]);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !remove.isPending) close(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">{t('dataset.deleteTitle', { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('dataset.deleteBody', { n: collection.count })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>{t('app.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={remove.isPending}
            onClick={(event) => { event.preventDefault(); remove.mutate(); }}>{t('records.deleteCollectionConfirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
