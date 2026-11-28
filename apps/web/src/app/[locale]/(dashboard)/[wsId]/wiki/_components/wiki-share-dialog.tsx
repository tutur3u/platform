'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import type { WikiSpaceVisibility } from '@tuturuuu/wiki-core/source';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { wikiHref } from '../_lib/routes';
import type { WikiShareSpace } from './wiki-page-actions';
import { wikiClient, wikiKeys } from './wiki-queries';
import { WikiSpaceMembers } from './wiki-space-members';
import { WikiVisibilityField } from './wiki-visibility-field';

export function WikiShareDialog({
  wsId,
  ws,
  space,
  open,
  onOpenChange,
}: {
  wsId: string;
  ws: string;
  space: WikiShareSpace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('wiki.share');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [visibility, setVisibility] = useState(space.visibility);
  const [hasLink, setHasLink] = useState(space.hasShareLink);
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const client = wikiClient(wsId);

  const update = useMutation({
    mutationFn: (payload: {
      visibility?: WikiSpaceVisibility;
      share_link?: boolean;
    }) => client.updateSpace(space.slug, payload),
    onSuccess: (result, payload) => {
      void queryClient.invalidateQueries({ queryKey: wikiKeys.spaces(wsId) });
      router.refresh();
      if (payload.share_link !== undefined) {
        setHasLink(payload.share_link);
        setLinkUrl(
          payload.share_link && result.share_token
            ? `${window.location.origin}${wikiHref(ws).space(space.slug)}?token=${encodeURIComponent(result.share_token)}`
            : null
        );
      } else toast.success(t('saved'));
    },
    onError: () => toast.error(t('failed')),
  });

  const copy = async () => {
    if (!linkUrl) return;
    try {
      await navigator.clipboard.writeText(linkUrl);
      toast.success(t('link_copied'));
    } catch {
      toast.error(t('link_copy_failed'));
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title', { space: space.title })}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="access">
          <TabsList className="w-full">
            <TabsTrigger value="access">{t('tab_access')}</TabsTrigger>
            <TabsTrigger value="members">{t('tab_members')}</TabsTrigger>
          </TabsList>
          <TabsContent className="space-y-4 pt-3" value="access">
            <WikiVisibilityField
              disabled={update.isPending}
              idPrefix="wiki-share-visibility"
              onChange={setVisibility}
              value={visibility}
            />
            <div className="flex justify-end">
              <Button
                disabled={update.isPending || visibility === space.visibility}
                onClick={() => update.mutate({ visibility })}
              >
                {t('save')}
              </Button>
            </div>
            {space.visibility === 'public' && (
              <div className="space-y-2 border-t pt-4">
                <Label htmlFor="wiki-share-link">{t('link_label')}</Label>
                {linkUrl ? (
                  <div className="flex gap-2">
                    <Input
                      id="wiki-share-link"
                      onFocus={(event) => event.currentTarget.select()}
                      placeholder={t('link_placeholder')}
                      readOnly
                      value={linkUrl}
                    />
                    <Button
                      aria-label={t('copy_link')}
                      onClick={copy}
                      size="icon"
                      variant="outline"
                    >
                      <Copy aria-hidden className="size-4" />
                    </Button>
                  </div>
                ) : (
                  <p
                    className="text-muted-foreground text-sm"
                    id="wiki-share-link"
                  >
                    {hasLink ? t('link_active') : t('link_none')}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    className="gap-2"
                    disabled={update.isPending}
                    onClick={() => update.mutate({ share_link: true })}
                    size="sm"
                    variant="outline"
                  >
                    <RefreshCw aria-hidden className="size-4" />
                    {hasLink ? t('link_regenerate') : t('link_create')}
                  </Button>
                  {hasLink && (
                    <Button
                      disabled={update.isPending}
                      onClick={() => update.mutate({ share_link: false })}
                      size="sm"
                      variant="ghost"
                    >
                      {t('link_revoke')}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </TabsContent>
          <TabsContent className="pt-3" value="members">
            <WikiSpaceMembers spaceSlug={space.slug} wsId={wsId} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
