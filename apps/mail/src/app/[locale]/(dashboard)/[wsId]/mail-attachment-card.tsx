'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, Paperclip } from '@tuturuuu/icons';
import {
  getMailAttachmentDownload,
  getMailAttachmentText,
  type MailAttachment,
} from '@tuturuuu/internal-api';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { Button } from '@tuturuuu/ui/button';
import { LoadingRegion, SkeletonText } from '@tuturuuu/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  mailAttachmentPreviewType,
  mailAttachmentPreviewUrl,
} from '@/lib/mail/attachment-preview';

const PDFViewer = dynamic(
  () =>
    import('@tuturuuu/ui/custom/education/modules/resources/pdf-viewer').then(
      (module) => module.PDFViewer
    ),
  { ssr: false }
);

const DocxPreview = dynamic(
  () => import('./mail-docx-preview').then((module) => module.MailDocxPreview),
  { ssr: false }
);

export function MailAttachmentCard({
  attachment,
}: {
  attachment: MailAttachment;
}) {
  const t = useTranslations('mail');
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const preview = mailAttachmentPreviewType(
    attachment.contentType,
    attachment.filename
  );
  const url = attachment.protectedUrl ?? undefined;
  const download = useMutation({
    mutationFn: async () => {
      if (!url) return;
      const file = await getMailAttachmentDownload(url);
      const objectUrl = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = attachment.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
    },
    onError: () => toast.error(t('attachment_download_failed')),
  });
  const textPreview = useQuery({
    queryKey: ['mail', 'attachment-text', url],
    queryFn: ({ signal }) => getMailAttachmentText(url!, signal),
    enabled: open && preview?.kind === 'text' && Boolean(url),
    retry: false,
    gcTime: 0,
  });
  const previewUrl = url
    ? withAppBase(mailAttachmentPreviewUrl(url))
    : undefined;
  return (
    <>
      <div className="flex min-w-0 items-center gap-2 rounded-xl bg-foreground/[0.045] p-3 text-sm">
        <Paperclip className="size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          {preview && url ? (
            <button
              className="block max-w-full truncate text-left font-medium underline-offset-4 hover:underline"
              onClick={() => {
                setFailed(false);
                setOpen(true);
              }}
              type="button"
              aria-label={t('preview_attachment', {
                filename: attachment.filename,
              })}
            >
              {attachment.filename}
            </button>
          ) : (
            <span className="block truncate">{attachment.filename}</span>
          )}
          <span className="text-muted-foreground text-xs">
            {Math.ceil(attachment.sizeBytes / 1024)} KB
          </span>
        </div>
        {url ? (
          <Button
            size="icon"
            variant="ghost"
            type="button"
            disabled={download.isPending}
            onClick={() => download.mutate()}
            aria-label={t('download_attachment', {
              filename: attachment.filename,
            })}
          >
            <Download className="size-4" />
          </Button>
        ) : null}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[90dvh] min-w-0 flex-col sm:max-w-5xl">
          <DialogHeader className="min-w-0 pr-6">
            <DialogTitle className="break-all">
              {attachment.filename}
            </DialogTitle>
            <DialogDescription>{t('attachment_preview')}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-auto rounded-lg bg-muted/30">
            {failed || (preview?.kind === 'text' && textPreview.isError) ? (
              <p className="p-6 text-muted-foreground text-sm">
                {t('attachment_preview_failed')}
              </p>
            ) : preview?.kind === 'image' ? (
              <img
                className="mx-auto max-h-[65dvh] max-w-full object-contain"
                src={previewUrl}
                alt={attachment.filename}
                onError={() => setFailed(true)}
              />
            ) : preview?.kind === 'video' ? (
              <video
                className="mx-auto max-h-[65dvh] max-w-full"
                controls
                preload="metadata"
                src={previewUrl}
                onError={() => setFailed(true)}
              />
            ) : preview?.kind === 'audio' ? (
              <audio
                className="w-full"
                controls
                preload="metadata"
                src={previewUrl}
                onError={() => setFailed(true)}
              />
            ) : preview?.kind === 'pdf' ? (
              <div className="mx-auto w-full max-w-4xl p-4">
                <PDFViewer
                  url={previewUrl!}
                  onLoadError={() => setFailed(true)}
                />
              </div>
            ) : open && preview?.kind === 'docx' && url ? (
              <DocxPreview url={url} filename={attachment.filename} />
            ) : preview?.kind === 'text' ? (
              textPreview.isPending ? (
                <LoadingRegion srLabel={t('loading')} className="p-6">
                  <SkeletonText lines={5} />
                </LoadingRegion>
              ) : (
                <pre className="max-h-[60dvh] whitespace-pre-wrap break-words p-4 font-mono text-sm leading-6">
                  {textPreview.data}
                </pre>
              )
            ) : null}
          </div>
          {url ? (
            <Button
              className="self-end"
              variant="secondary"
              type="button"
              disabled={download.isPending}
              onClick={() => download.mutate()}
            >
              <Download className="size-4" />
              {t('download')}
            </Button>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
