'use client';

import type { ShortenerLink } from '@tuturuuu/internal-api/shortener-manager';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ToggleRow } from './toggle-row';
import {
  shortenerErrorCode,
  useDeleteShortenerLink,
} from './use-shortener-links';

export function DeleteLinkDialog({
  link,
  open,
  onOpenChange,
}: {
  link: ShortenerLink;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('shortener-manager');
  const id = useId();
  const [override, setOverride] = useState(false);
  const remove = useDeleteShortenerLink();
  const blocked = link.protected && !override;

  const confirm = () =>
    remove.mutate(
      { slug: link.slug, forceProtected: link.protected },
      {
        onSuccess: () => {
          toast.success(t('deleted'));
          onOpenChange(false);
        },
        onError: (error) =>
          toast.error(t(`errors.${shortenerErrorCode(error)}`)),
      }
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('delete_title', { slug: link.slug })}</DialogTitle>
          <DialogDescription>{t('delete_description')}</DialogDescription>
        </DialogHeader>
        {link.protected && (
          <ToggleRow
            id={`${id}-override`}
            label={t('fields.override')}
            description={t('override_description')}
            checked={override}
            onCheckedChange={setOverride}
          />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={blocked || remove.isPending}
            onClick={confirm}
          >
            {t('delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
