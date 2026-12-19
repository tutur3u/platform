'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import {
  nextSiteSortOrder,
  SITE_SLUG_MAX,
  type SiteSection,
  slugifySiteTitle,
} from '@/lib/site/site-model';
import { createSitePage, siteKeys } from './site-actions';
import { siteHref } from './site-href';

export function SiteNewPageDialog({
  wsId,
  ws,
  section,
}: {
  wsId: string;
  ws: string;
  section: SiteSection;
}) {
  const t = useTranslations('wiki.site');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState<string | null>(null);
  const effectiveSlug = slug ?? slugifySiteTitle(title);
  const taken = section.pages.some((page) => page.slug === effectiveSlug);

  const create = useMutation({
    mutationFn: () =>
      createSitePage(
        wsId,
        section.id,
        { title: title.trim(), slug: effectiveSlug },
        nextSiteSortOrder(section.pages)
      ),
    onSuccess: async (entry) => {
      await queryClient.invalidateQueries({ queryKey: siteKeys.site(wsId) });
      setOpen(false);
      router.push(siteHref(ws).page(entry.id));
    },
    onError: () => toast.error(t('create_failed')),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !effectiveSlug || taken || create.isPending) return;
    create.mutate();
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setTitle('');
          setSlug(null);
        }
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden />
          {t('new_page')}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-5" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {t('new_page_in', { section: section.title })}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="site-new-title">{t('title_label')}</Label>
            <Input
              autoFocus
              id="site-new-title"
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t('title_placeholder')}
              required
              value={title}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="site-new-slug">{t('slug_label')}</Label>
            <Input
              aria-describedby="site-new-slug-hint"
              aria-invalid={taken}
              id="site-new-slug"
              maxLength={SITE_SLUG_MAX}
              onChange={(event) => setSlug(event.target.value.toLowerCase())}
              placeholder={t('slug_placeholder')}
              value={effectiveSlug}
            />
            <p
              className="text-muted-foreground text-xs"
              id="site-new-slug-hint"
              role={taken ? 'alert' : undefined}
            >
              {taken ? t('slug_taken') : t('slug_hint')}
            </p>
          </div>
          <DialogFooter>
            <Button
              disabled={
                !title.trim() || !effectiveSlug || taken || create.isPending
              }
              type="submit"
            >
              {t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
