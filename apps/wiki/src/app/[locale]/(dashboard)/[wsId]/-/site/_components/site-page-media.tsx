'use client';

import { useMutation } from '@tanstack/react-query';
import { ImagePlus } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { SiteImage, SitePage } from '@/lib/site/site-model';
import { addSitePageImage, setSitePageCover } from './site-actions';

const IMAGE_TYPES = 'image/png,image/jpeg,image/webp';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

type MediaAction =
  | { kind: 'upload'; file: File }
  | { kind: 'cover'; image: SiteImage };

export function SitePageMedia({
  wsId,
  page,
  images,
  collectionType,
}: {
  wsId: string;
  page: SitePage;
  images: SiteImage[];
  collectionType: string;
}) {
  const t = useTranslations('wiki.site');
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState('');
  const act = useMutation({
    mutationFn: async (action: MediaAction) => {
      if (action.kind === 'upload')
        await addSitePageImage(wsId, page, collectionType, action.file, alt);
      else await setSitePageCover(wsId, page.id, action.image.id);
    },
    onSuccess: (_result, action) => {
      if (action.kind === 'upload') setAlt('');
      toast.success(t(action.kind === 'upload' ? 'image_added' : 'cover_set'));
      router.refresh();
    },
    onError: () => toast.error(t('image_failed')),
  });

  const upload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(t('image_too_large'));
      return;
    }
    act.mutate({ kind: 'upload', file });
  };

  return (
    <section aria-labelledby="site-media-heading" className="space-y-3">
      <h2 className="font-semibold text-base" id="site-media-heading">
        {t('media')}
      </h2>
      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {images.map((image) => (
            <li className="space-y-2 rounded-lg border p-2" key={image.id}>
              <img
                alt={image.alt}
                className="aspect-video w-full rounded-md bg-muted object-cover"
                loading="lazy"
                src={image.url}
              />
              {image.isCover ? (
                <Badge size="sm" variant="success">
                  {t('cover')}
                </Badge>
              ) : (
                <Button
                  disabled={act.isPending}
                  onClick={() => act.mutate({ kind: 'cover', image })}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {t('set_cover')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-2">
          <Label htmlFor="site-media-alt">{t('image_alt_label')}</Label>
          <Input
            id="site-media-alt"
            maxLength={300}
            onChange={(event) => setAlt(event.target.value)}
            placeholder={t('image_alt_placeholder')}
            value={alt}
          />
        </div>
        <input
          accept={IMAGE_TYPES}
          aria-label={t('add_image')}
          className="sr-only"
          onChange={(event) => {
            upload(event.target.files?.[0]);
            event.target.value = '';
          }}
          ref={fileInput}
          tabIndex={-1}
          type="file"
        />
        <Button
          disabled={act.isPending}
          onClick={() => fileInput.current?.click()}
          type="button"
          variant="outline"
        >
          <ImagePlus aria-hidden />
          {t('add_image')}
        </Button>
      </div>
    </section>
  );
}
