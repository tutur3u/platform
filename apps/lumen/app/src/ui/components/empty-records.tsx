import { useQuery } from '@tanstack/react-query';
import { ClipboardList, FlaskConical, Plus, SearchX, Sparkles, Upload, Users } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { STARTER_TEMPLATES } from '../lib/templates';
import { collectionsQuery } from '../queries';
import type { Collection } from '../types';
import { CollectionIcon } from './collection-icon';
import { DatasetDialog, type DatasetTemplate } from './dataset-dialog';

const TEMPLATE_ICONS = { onboarding: ClipboardList, contacts: Users, research: FlaskConical } as const;

export function EmptyRecords({
  collection,
  filtered,
  onGenerate,
  onAdd,
  onImport,
}: {
  collection: Collection;
  filtered: boolean;
  onGenerate: () => void;
  onAdd: () => void;
  onImport: () => void;
}) {
  const { t } = useI18n();
  const collections = useQuery(collectionsQuery);
  const [template, setTemplate] = useState<DatasetTemplate | null>(null);
  const firstRun = (collections.data ?? []).every((item) => item.count === 0);

  if (filtered) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
        <SearchX className="size-8 text-muted-foreground" aria-hidden="true" />
        <p className="text-muted-foreground">{t('records.noMatch')}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-6 rounded-lg border border-dashed px-6 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted">
        <CollectionIcon collection={collection} className="size-6 text-muted-foreground" />
      </div>
      <div className="max-w-md space-y-1">
        <h2 className="font-semibold text-lg">{firstRun ? t('onboarding.title') : t('records.emptyTitle')}</h2>
        <p className="text-muted-foreground text-sm">{firstRun ? t('onboarding.body') : t('records.emptyBody')}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onGenerate}>
          <Sparkles aria-hidden="true" />
          {t('generate.button')}
        </Button>
        <Button variant="outline" onClick={onAdd}>
          <Plus aria-hidden="true" />
          {t('records.add')}
        </Button>
        <Button variant="outline" onClick={onImport}>
          <Upload aria-hidden="true" />
          {t('import.title')}
        </Button>
      </div>
      {firstRun && (
        <div className="w-full max-w-2xl space-y-3 pt-2">
          <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">{t('onboarding.templates')}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {STARTER_TEMPLATES.map((item) => {
              const Icon = TEMPLATE_ICONS[item.id as keyof typeof TEMPLATE_ICONS];
              return (
                <button
                  key={item.id}
                  type="button"
                  className="flex flex-col items-start gap-2 rounded-lg border bg-card p-4 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setTemplate(item.build(t))}
                >
                  <Icon className="size-5 text-muted-foreground" aria-hidden="true" />
                  <span className="font-medium text-sm">{t(item.title)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <DatasetDialog open={template !== null} onOpenChange={(open) => !open && setTemplate(null)} template={template ?? undefined} />
    </div>
  );
}
