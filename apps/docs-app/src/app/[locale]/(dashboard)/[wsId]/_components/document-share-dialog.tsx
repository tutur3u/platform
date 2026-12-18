'use client';

import {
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
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { Separator } from '@tuturuuu/ui/separator';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { QRCodeCanvas } from 'qrcode.react';
import { useId, useState } from 'react';
import { TTR_URL } from '@/constants/common';

type Visibility = 'public' | 'private';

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
  const [pending, setPending] = useState<Visibility | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const idPrefix = useId();
  // Web serves the public reader for shared documents.
  const publicLink = `${TTR_URL}/documents/${documentId}`;
  const current: Visibility = isPublic ? 'public' : 'private';

  const changeVisibility = async (next: Visibility) => {
    if (next === current || pending) return;
    setPending(next);
    try {
      await onUpdateVisibility(next === 'public');
      setCopiedLink(false);
    } finally {
      setPending(null);
    }
  };

  const options = [
    { value: 'private', label: t('visibility_private'), Icon: Lock },
    { value: 'public', label: t('visibility_public'), Icon: Globe },
  ] as const;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('share_title')}</DialogTitle>
          <DialogDescription>
            {isPublic ? t('share_public_hint') : t('share_private_hint')}
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={current}
          onValueChange={(value) => void changeVisibility(value as Visibility)}
          disabled={pending !== null}
          aria-label={t('share_title')}
          className="gap-2"
        >
          {options.map(({ value, label, Icon }) => (
            <label
              key={value}
              htmlFor={`${idPrefix}-${value}`}
              className={cn(
                'flex items-center gap-3 rounded-lg border p-3 text-sm transition-colors',
                pending === null
                  ? 'cursor-pointer hover:bg-accent/50'
                  : 'cursor-not-allowed',
                current === value && 'border-primary bg-accent hover:bg-accent'
              )}
            >
              <RadioGroupItem id={`${idPrefix}-${value}`} value={value} />
              {pending === value ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              ) : (
                <Icon className="size-4 text-muted-foreground" />
              )}
              <span className="line-clamp-1">{label}</span>
            </label>
          ))}
        </RadioGroup>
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
