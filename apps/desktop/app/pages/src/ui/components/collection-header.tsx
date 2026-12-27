import { isDefaultCollection } from '../../domain/templates';
import { useNavigate } from '@tanstack/react-router';
import {
  Archive,
  ChartNoAxesCombined,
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
import { TITLE_LINE } from '../routes/explorer/section-head';
import { CollectionIconPicker } from './collection-icon-picker';
import { PopulateDialog } from './populate/populate-dialog';
import { usePopulateText } from './populate/use-populate-text';

export function CollectionHeader({
  collection,
  count,
  onGenerate,
  onAdd,
  onImport,
  onExport,
  onAsk,
  onEditFields,
  onSnapshot,
  onRelevance,
}: {
  collection: Collection;
  /** How many records are shown, in words. */
  count: string;
  onGenerate: () => void;
  onAdd: () => void;
  onImport: () => void;
  onExport: (format: 'csv' | 'json') => void;
  onAsk: () => void;
  onEditFields: () => void;
  onSnapshot: () => void;
  onRelevance: () => void;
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
      void navigate({ to: '/explorer', search: {} });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-2">
      <div className="mr-auto flex min-w-0 items-center gap-3">
        <div className="collection-header-icon">
          <CollectionIconPicker collection={collection} />
        </div>
        <div className="min-w-0">
          <div className={TITLE_LINE}>
            <h2 className="truncate font-semibold text-lg" title={collectionName(collection)}>{collectionName(collection)}</h2>
            {dataset && <Button variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground"
              title={t('dataset.editTitle')} aria-label={t('dataset.editTitle')} onClick={onEditFields}>
              <Pencil aria-hidden="true" />
            </Button>}
          </div>
          <p aria-live="polite" className="text-muted-foreground text-sm">{count}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" id="guide-generate" size="sm" className="h-9 max-md:hidden" onClick={onGenerate}>
          <Sparkles aria-hidden="true" />
          {t('generate.button')}
        </Button>
        <Button id="guide-relations" size="sm" className="h-9" onClick={onAdd}>
          <Plus aria-hidden="true" />
          {t('records.add')}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('records.more.actions')} title={t('records.more.actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={onAsk}>
              <MessageSquareText />
              {t('ask.button')}
            </DropdownMenuItem>
            <DropdownMenuItem className="md:hidden" onSelect={onGenerate}>
              <Sparkles />
              {t('generate.button')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onImport}>
              <Upload />
              {t('import.title')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPopulating(true)}>
              <WandSparkles />
              {p('populate.button')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onRelevance}>
              <ChartNoAxesCombined />
              {t('data.relevanceHistory')}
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
            <DropdownMenuItem onSelect={onSnapshot}>
              <Archive />
              {t('data.snapshot')}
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
