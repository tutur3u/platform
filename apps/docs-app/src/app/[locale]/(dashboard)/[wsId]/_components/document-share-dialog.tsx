'use client';

import {
  Check,
  CheckCheck,
  ExternalLink,
  Globe,
  LinkIcon,
  Loader2,
  Lock,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Separator } from '@tuturuuu/ui/separator';
import { useTranslations } from 'next-intl';
import { QRCodeCanvas } from 'qrcode.react';
import { useState } from 'react';
import { TTR_URL } from '@/constants/common';

interface DocumentShareDialogProps {
  isOpen: boolean;
  onClose: () => void;
  documentId: string;
  isPublic: boolean;
  onUpdateVisibility: (isPublic: boolean) => Promise<void>;
}

export default function DocumentShareDialog({
  isOpen,
  onClose,
  documentId,
  isPublic,
  onUpdateVisibility,
}: DocumentShareDialogProps) {
  const t = useTranslations('docs-app');
  const [updating, setUpdating] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  // Web serves the public reader for shared documents.
  const publicLink = `${TTR_URL}/documents/${documentId}`;

  const changeVisibility = async (next: boolean) => {
    setUpdating(true);
    await onUpdateVisibility(next);
    setCopiedLink(false);
    setUpdating(false);
  };
  const visibilityIcon = (selected: boolean, Icon: typeof Globe) =>
    selected ? (
      <Check className="size-4" />
    ) : updating ? (
      <Loader2 className="size-4 animate-spin" />
    ) : (
      <Icon className="size-4" />
    );

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('share_title')}</DialogTitle>
          <DialogDescription>
            {isPublic ? t('share_public_hint') : t('share_private_hint')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            onClick={() => void changeVisibility(true)}
            disabled={isPublic || updating}
          >
            {visibilityIcon(isPublic, Globe)}
            <span className="line-clamp-1">{t('visibility_public')}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            onClick={() => void changeVisibility(false)}
            disabled={!isPublic || updating}
          >
            {visibilityIcon(!isPublic, Lock)}
            <span className="line-clamp-1">{t('visibility_private')}</span>
          </Button>
        </div>
        {isPublic && (
          <>
            <Separator />
            <div className="flex items-center justify-center">
              <QRCodeCanvas
                value={publicLink}
                size={256}
                marginSize={2}
                className="rounded-lg"
                aria-label={t('share_qr')}
              />
            </div>
          </>
        )}
        <Separator />
        <div className="grid w-full gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void navigator.clipboard.writeText(publicLink);
              setCopiedLink(true);
              setTimeout(() => setCopiedLink(false), 2000);
            }}
            disabled={!isPublic || copiedLink}
          >
            {copiedLink ? (
              <CheckCheck className="size-4" />
            ) : (
              <LinkIcon className="size-4" />
            )}
            {copiedLink ? t('link_copied') : t('copy_link')}
          </Button>
          <Button type="button" asChild={isPublic} disabled={!isPublic}>
            {isPublic ? (
              <a href={publicLink} target="_blank" rel="noopener">
                <ExternalLink className="size-4" />
                {t('open_link')}
              </a>
            ) : (
              <>
                <ExternalLink className="size-4" />
                {t('open_link')}
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
