'use client';

import {
  shortLinkSlug,
  shortLinkUrl,
} from '@tuturuuu/internal-api/shortener-links';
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
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { SlugField } from './slug-field';
import { ToggleRow } from './toggle-row';
import {
  shortenerErrorCode,
  useCreateShortenerLink,
  useUpdateShortenerLink,
} from './use-shortener-links';

const EXPIRY_OPTIONS = ['never', '1d', '7d', '30d', '90d'] as const;
type Expiry = (typeof EXPIRY_OPTIONS)[number];

type FormMode = { kind: 'create' } | { kind: 'edit'; link: ShortenerLink };

export function LinkFormDialog({
  mode,
  open,
  onOpenChange,
}: {
  mode: FormMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('shortener-manager');
  const ids = useId();
  const link = mode.kind === 'edit' ? mode.link : null;
  const [url, setUrl] = useState(link?.link ?? '');
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState(link?.title ?? '');
  const [protectedLink, setProtectedLink] = useState(link?.protected ?? false);
  const [override, setOverride] = useState(false);
  const [expiry, setExpiry] = useState<Expiry>('never');
  const create = useCreateShortenerLink();
  const update = useUpdateShortenerLink();
  const pending = create.isPending || update.isPending;

  const urlValid = shortLinkUrl.safeParse(url.trim()).success;
  const slugValid = slug === '' || shortLinkSlug.safeParse(slug).success;
  const needsOverride = Boolean(link?.protected) && !override;
  const canSubmit = urlValid && slugValid && !needsOverride && !pending;

  const onError = (error: unknown) =>
    toast.error(t(`errors.${shortenerErrorCode(error)}`));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    const trimmedTitle = title.trim();
    if (!link) {
      create.mutate(
        {
          url: url.trim(),
          customSlug: slug || undefined,
          title: trimmedTitle || undefined,
          protected: protectedLink,
          expires: expiry === 'never' ? undefined : expiry,
        },
        {
          onSuccess: () => {
            toast.success(t('created'));
            onOpenChange(false);
          },
          onError,
        }
      );
      return;
    }
    update.mutate(
      {
        slug: link.slug,
        input: {
          url: url.trim() === link.link ? undefined : url.trim(),
          title:
            trimmedTitle && trimmedTitle !== link.title
              ? trimmedTitle
              : undefined,
          protected: protectedLink,
          forceProtected: link.protected || undefined,
        },
      },
      {
        onSuccess: () => {
          toast.success(t('updated'));
          onOpenChange(false);
        },
        onError,
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="space-y-6">
          <DialogHeader>
            <DialogTitle>
              {link ? t('edit_title', { slug: link.slug }) : t('create_title')}
            </DialogTitle>
            <DialogDescription>
              {link ? t('edit_description') : t('create_description')}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${ids}-url`}>{t('fields.url')}</Label>
              <Input
                id={`${ids}-url`}
                type="url"
                inputMode="url"
                required
                value={url}
                placeholder={t('placeholders.url')}
                aria-invalid={url !== '' && !urlValid}
                onChange={(event) => setUrl(event.target.value)}
              />
            </div>

            {!link && (
              <SlugField
                id={`${ids}-slug`}
                value={slug}
                valid={slugValid}
                onChange={setSlug}
              />
            )}

            <div className="space-y-2">
              <Label htmlFor={`${ids}-title`}>{t('fields.title')}</Label>
              <Input
                id={`${ids}-title`}
                value={title}
                maxLength={200}
                placeholder={t('placeholders.title')}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>

            {!link && (
              <div className="space-y-2">
                <Label htmlFor={`${ids}-expiry`}>{t('fields.expiry')}</Label>
                <Select
                  value={expiry}
                  onValueChange={(value) => setExpiry(value as Expiry)}
                >
                  <SelectTrigger id={`${ids}-expiry`} className="w-full">
                    <SelectValue placeholder={t('placeholders.expiry')} />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPIRY_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {t(`expiry.${option}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <ToggleRow
              id={`${ids}-protected`}
              label={t('fields.protected')}
              description={t('protected_description')}
              checked={protectedLink}
              onCheckedChange={setProtectedLink}
            />
            {link?.protected && (
              <ToggleRow
                id={`${ids}-override`}
                label={t('fields.override')}
                description={t('override_description')}
                checked={override}
                onCheckedChange={setOverride}
              />
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {link ? t('save') : t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
