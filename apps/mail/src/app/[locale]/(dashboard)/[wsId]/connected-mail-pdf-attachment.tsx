'use client';

import { Download } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { MailPdfViewer } from './mail-pdf-viewer';

export function ConnectedMailPdfAttachment({
  filename,
  href,
}: {
  filename: string;
  href: string;
}) {
  const t = useTranslations('mail');
  const [failed, setFailed] = useState(false);
  return (
    <Dialog onOpenChange={(open) => open && setFailed(false)}>
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <DialogTrigger asChild>
          <button
            aria-label={t('preview_attachment', { filename })}
            className="min-w-0 truncate underline-offset-4 hover:underline"
            type="button"
          >
            {filename}
          </button>
        </DialogTrigger>
        <Button asChild size="icon" variant="ghost">
          <a aria-label={t('download_attachment', { filename })} href={href}>
            <Download className="size-4" />
          </a>
        </Button>
      </div>
      <DialogContent className="flex max-h-[90dvh] min-w-0 flex-col sm:max-w-5xl">
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle className="break-all">{filename}</DialogTitle>
          <DialogDescription>{t('attachment_preview')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-auto rounded-lg bg-muted/30">
          {failed ? (
            <p role="status" className="p-6 text-muted-foreground text-sm">
              {t('attachment_preview_failed')}
            </p>
          ) : (
            <div className="mx-auto w-full max-w-4xl p-4">
              <MailPdfViewer url={href} onLoadError={() => setFailed(true)} />
            </div>
          )}
        </div>
        <Button asChild className="self-end" variant="secondary">
          <a href={href}>
            <Download className="size-4" />
            {t('download')}
          </a>
        </Button>
      </DialogContent>
    </Dialog>
  );
}
