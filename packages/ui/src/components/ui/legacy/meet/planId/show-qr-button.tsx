'use client';

import { QrCode } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { QRCodeCanvas } from 'qrcode.react';
import CopyLinkButton from './copy-link-button';

export default function ShowQRButton({ url }: { url: string }) {
  const t = useTranslations();
  const label = t('meet-together-plan-details.show_qr_code');

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={!url} aria-label={label}>
          <QrCode />
          <span className="hidden sm:inline">{label}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('common.qr_code')}</DialogTitle>
          <DialogDescription>
            {t('meet-together-plan-details.qr_code_description')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-center">
          <div className="rounded-xl border bg-card p-3">
            <QRCodeCanvas value={url} size={232} marginSize={4} />
          </div>
        </div>
        <DialogFooter>
          <CopyLinkButton url={url} variant="outline" className="w-full" />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
