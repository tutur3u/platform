'use client';

import { useMutation } from '@tanstack/react-query';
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
import {
  canMoveWikiPage,
  isWithinWikiPath,
  joinWikiPath,
  lastWikiSegment,
  parentWikiPath,
  wikiSourcePathSchema,
} from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { wikiClient } from './wiki-queries';
import type { WikiTreePage } from './wiki-space-tree';

const ROOT = '__root__';

export function WikiMoveDialog({
  wsId,
  spaceSlug,
  page,
  pages,
  onClose,
  onMoved,
}: {
  wsId: string;
  spaceSlug: string;
  page: WikiTreePage;
  pages: WikiTreePage[];
  onClose: () => void;
  onMoved: (path: string) => void;
}) {
  const t = useTranslations('wiki.move');
  const [parent, setParent] = useState(parentWikiPath(page.path) || ROOT);
  const [slug, setSlug] = useState(lastWikiSegment(page.path));
  const target = joinWikiPath(parent === ROOT ? '' : parent, slug);
  const taken = pages.some((row) => row.path === target && row.id !== page.id);
  const valid =
    !slug.includes('/') &&
    wikiSourcePathSchema.safeParse(slug).success &&
    target.split('/').length <= 8 &&
    canMoveWikiPage(page.path, target) &&
    target !== page.path &&
    !taken;

  const move = useMutation({
    mutationFn: () =>
      wikiClient(wsId).movePage(spaceSlug, page.path, {
        to_path: target,
        base_revision: page.revision,
      }),
    onSuccess: (result) => onMoved(result.path),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : t('failed')),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && !move.isPending) move.mutate();
  };

  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-5" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('title', { title: page.title })}</DialogTitle>
            <DialogDescription>{t('description')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="wiki-move-parent">{t('parent_label')}</Label>
            <Select onValueChange={setParent} value={parent}>
              <SelectTrigger className="w-full" id="wiki-move-parent">
                <SelectValue placeholder={t('parent_placeholder')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ROOT}>{t('root')}</SelectItem>
                {pages
                  .filter((row) => !isWithinWikiPath(row.path, page.path))
                  .map((row) => (
                    <SelectItem key={row.id} value={row.path}>
                      {row.title} · {row.path}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="wiki-move-slug">{t('slug_label')}</Label>
            <Input
              aria-invalid={!valid && target !== page.path}
              id="wiki-move-slug"
              onChange={(event) => setSlug(event.target.value.toLowerCase())}
              placeholder={t('slug_placeholder')}
              value={slug}
            />
            <p className="break-all text-muted-foreground text-xs">
              {taken ? t('taken') : t('preview', { path: target })}
            </p>
          </div>
          <DialogFooter>
            <Button onClick={onClose} type="button" variant="ghost">
              {t('cancel')}
            </Button>
            <Button disabled={!valid || move.isPending} type="submit">
              {t('submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
