import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@tuturuuu/ui/dialog';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useState } from 'react';
import { useI18n } from '../i18n';

/** The licences of everything Lumen is made of. The text is written when Lumen is built and comes with it. */
export function NoticesDialog() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const notices = useQuery({
    queryKey: ['notices'], enabled: open, staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const response = await fetch('/assets/licences.txt', { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    },
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="ghost">{t('about.notices')}</Button></DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('about.notices')}</DialogTitle>
          <DialogDescription>{t('about.noticesHint')}</DialogDescription>
        </DialogHeader>
        {notices.data ? (
          // Focusable, so the keyboard can scroll it.
          <pre tabIndex={0} role="region" aria-label={t('about.notices')} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-3 font-mono text-xs focus-visible:outline-2 focus-visible:outline-ring">{notices.data}</pre>
        ) : notices.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            <p>{t('about.noticesFailed')}</p>
            <Button size="sm" variant="outline" onClick={() => void notices.refetch()}>{t('app.retry')}</Button>
          </div>
        ) : <Skeleton className="h-64 w-full" />}
      </DialogContent>
    </Dialog>
  );
}
