import { isDefaultCollection } from '../../domain/templates';
import { useNavigate } from '@tanstack/react-router';
import {
  Download,
  FileJson,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  WandSparkles,
} from '@tuturuuu/icons/lucide';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './single-line-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { Collection } from '../types';
import { CollectionIconPicker } from './collection-icon-picker';
import { PopulateDialog } from './populate/populate-dialog';
import { usePopulateText } from './populate/use-populate-text';

export function CollectionHeader({
  collection,
  total,
  onGenerate,
  onAdd,
  onImport,
  onExport,
  onAsk,
  onEditFields,
}: {
  collection: Collection;
  total?: number;
  onGenerate: () => void;
  onAdd: () => void;
  onImport: () => void;
  onExport: (format: 'csv' | 'json') => void;
  onAsk: () => void;
  onEditFields: () => void;
}) {
  const { t, collectionName, errorMessage } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [populating, setPopulating] = useState(false);
  const { p } = usePopulateText();
  const dataset = collection.kind === 'dataset' && !isDefaultCollection(collection.id);

  const remove = async () => {
    try {
      await api(`/api/collections/${collection.id}`, { method: 'DELETE' });
      await client.invalidateQueries({ queryKey: ['collections'] });
      toast.success(t('dataset.deleted', { name: collection.name }));
      void navigate({ to: '/c/$collectionId', params: { collectionId: 'default-notes' }, search: {} });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <div className="collection-header-icon">
          <CollectionIconPicker collection={collection} />
        </div>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1">
            <h1 className="truncate font-semibold text-2xl tracking-tight">{collectionName(collection)}</h1>
            {dataset && <Button variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground"
              title={t('dataset.editTitle')} aria-label={t('dataset.editTitle')} onClick={onEditFields}>
              <Pencil aria-hidden="true" />
            </Button>}
          </div>
          <p className="text-muted-foreground text-sm">{t('records.count', { n: total ?? collection.count })}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={onAsk} className="hidden sm:inline-flex">
          <MessageSquareText aria-hidden="true" />
          {t('ask.button')}
        </Button>
        <Button id="guide-relations" variant="outline" onClick={onAdd}>
          <Plus aria-hidden="true" />
          {t('records.add')}
        </Button>
        <Button variant="outline" id="guide-generate" className="hidden lg:inline-flex" onClick={onGenerate}>
          <Sparkles aria-hidden="true" />
          {t('generate.button')}
        </Button>
        <Button onClick={() => setPopulating(true)}>
          <WandSparkles aria-hidden="true" />
          {p('populate.button')}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('records.more.actions')} title={t('records.more.actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem className="sm:hidden" onSelect={onAsk}>
              <MessageSquareText />
              {t('ask.button')}
            </DropdownMenuItem>
            <DropdownMenuItem className="lg:hidden" onSelect={onGenerate}>
              <Sparkles />
              {t('generate.button')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onImport}>
              <Upload />
              {t('import.title')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('records.export')}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => onExport('csv')}>
              <Download />
              {t('records.exportCsv')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onExport('json')}>
              <FileJson />
              {t('records.exportJson')}
            </DropdownMenuItem>
            {dataset && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onEditFields}>
                  <Pencil />
                  {t('dataset.editTitle')}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
                  <Trash2 />
                  {t('records.deleteCollection')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {populating && <PopulateDialog open onOpenChange={setPopulating} collectionId={collection.id} />}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('dataset.deleteTitle', { name: collectionName(collection) })}</AlertDialogTitle>
            <AlertDialogDescription>{t('dataset.deleteBody', { n: collection.count })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void remove()}>
              {t('records.deleteCollectionConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </header>
  );
}
