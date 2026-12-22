import { Info } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';

/** Says where edits go: nothing publishes a world yet. */
export function WorldHostingNotice() {
  const t = useTranslations('worlds.hosting');
  return (
    <aside
      aria-label={t('label')}
      className="flex items-start gap-2 rounded-lg border border-border bg-card px-3 py-2 text-muted-foreground text-sm"
    >
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p>{t('notice')}</p>
    </aside>
  );
}
