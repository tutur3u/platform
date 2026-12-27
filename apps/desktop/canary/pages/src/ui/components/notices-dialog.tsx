import { useQuery } from '@tanstack/react-query';
import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { type ReactNode, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { LicenceBrowser } from './licence-browser';

/** Written by `build.ts`. A script, because these pages may load scripts of the app and fetch nothing. */
const LIST = '/assets/licences.js';

/** The licences of everything the app is made of. The text is written when the app is built and comes with it. */
export function NoticesDialog({
  hint,
  children,
}: {
  /** Instead of the one about Lumen. */ hint?: string;
  /** The button that opens it. */ children?: ReactNode;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const notices = useQuery({
    queryKey: ['notices'],
    networkMode: 'always',
    enabled: open,
    staleTime: Infinity,
    queryFn: async () => {
      const list: { default: string } = await import(LIST);
      if (typeof list.default !== 'string' || !list.default.trim())
        throw new Error('Empty licence list');
      return list.default;
    },
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {children ?? (
          <Button size="sm" variant="ghost">
            {t('about.notices')}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        ref={dialog}
        className="licence-dialog"
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          const back =
            dialog.current?.querySelector<HTMLButtonElement>('.licence-back');
          if (back?.getClientRects().length) {
            event.preventDefault();
            back.click();
          }
        }}
      >
        <DialogHeader className="border-b py-4 pr-12 pl-5 text-left">
          <DialogTitle>{t('about.notices')}</DialogTitle>
          <DialogDescription className="sr-only">
            {hint ?? t('about.noticesHint')}
          </DialogDescription>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('app.close')}
              className="absolute top-2 right-2"
            >
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </DialogHeader>
        {notices.data ? (
          <LicenceBrowser raw={notices.data} />
        ) : notices.isError ? (
          <div
            role="alert"
            className="m-auto flex flex-wrap items-center gap-3 p-5 text-sm"
          >
            <p>{t('about.noticesFailed')}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void notices.refetch()}
            >
              {t('app.retry')}
            </Button>
          </div>
        ) : (
          <div className="p-5" role="status">
            <span className="sr-only">{t('app.loading')}</span>
            <Skeleton className="h-64 w-full" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
