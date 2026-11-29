'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons';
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
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import {
  slugifyWikiSegment,
  type WikiSpaceVisibility,
  wikiSourceSpaceSlugSchema,
} from '@tuturuuu/wiki-core/source';
import { useRouter } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { wikiHref } from '../_lib/routes';
import { wikiClient, wikiKeys } from './wiki-queries';
import { WikiVisibilityField } from './wiki-visibility-field';

export function NewSpaceDialog({ wsId, ws }: { wsId: string; ws: string }) {
  const t = useTranslations('wiki.new_space');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] =
    useState<WikiSpaceVisibility>('workspace');
  const effectiveSlug = slugEdited ? slug : slugifyWikiSegment(title, '');
  const slugValid = wikiSourceSpaceSlugSchema.safeParse(effectiveSlug).success;

  const create = useMutation({
    mutationFn: () =>
      wikiClient(wsId).createSpace({
        slug: effectiveSlug,
        title: title.trim(),
        description: description.trim(),
        visibility,
      }),
    onSuccess: async ({ space }) => {
      await queryClient.invalidateQueries({ queryKey: wikiKeys.spaces(wsId) });
      setOpen(false);
      router.push(wikiHref(ws).space(space.slug));
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : t('failed')),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !slugValid || create.isPending) return;
    create.mutate();
  };

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger asChild>
        {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
        <Button className="gap-2">
          <Plus aria-hidden className="size-4" />
          {t('trigger')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-5" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>{t('description')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="wiki-space-title">{t('name_label')}</Label>
            <Input
              autoFocus
              id="wiki-space-title"
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t('name_placeholder')}
              required
              value={title}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="wiki-space-slug">{t('slug_label')}</Label>
            <Input
              aria-describedby="wiki-space-slug-hint"
              aria-invalid={effectiveSlug !== '' && !slugValid}
              id="wiki-space-slug"
              maxLength={63}
              onChange={(event) => {
                setSlugEdited(true);
                setSlug(event.target.value.toLowerCase());
              }}
              placeholder={t('slug_placeholder')}
              value={effectiveSlug}
            />
            <p
              className="text-muted-foreground text-xs"
              id="wiki-space-slug-hint"
            >
              {t('slug_hint')}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="wiki-space-description">{t('summary_label')}</Label>
            <Textarea
              id="wiki-space-description"
              maxLength={2000}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('summary_placeholder')}
              rows={2}
              value={description}
            />
          </div>
          <WikiVisibilityField
            idPrefix="wiki-new-space-visibility"
            onChange={setVisibility}
            value={visibility}
          />
          <DialogFooter>
            <Button
              onClick={() => setOpen(false)}
              type="button"
              variant="ghost"
            >
              {t('cancel')}
            </Button>
            <Button
              disabled={!title.trim() || !slugValid || create.isPending}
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
