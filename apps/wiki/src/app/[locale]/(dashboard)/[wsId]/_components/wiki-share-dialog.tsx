'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { LoadingRegion, SkeletonLine } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import type { WikiSpaceVisibility } from '@tuturuuu/wiki-core/source';
import { TTR_URL } from '@/constants/common';
import { useRouter } from '@/i18n/routing';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { WikiShareSpace } from './wiki-page-actions';
import { wikiClient, wikiKeys } from './wiki-queries';
import { WikiSpaceMembers } from './wiki-space-members';
import { WikiVisibilityField } from './wiki-visibility-field';

export function WikiShareDialog({
  wsId,
  space,
  open,
  onOpenChange,
}: {
  wsId: string;
  space: WikiShareSpace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('wiki.share');
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [visibility, setVisibility] = useState(space.visibility);
  const [savedVisibility, setSavedVisibility] = useState(space.visibility);
  const client = wikiClient(wsId);
  const shareLinkKey = ['wiki-share-link', wsId, space.slug] as const;
  const shareLink = useQuery({
    queryKey: shareLinkKey,
    queryFn: () => client.getShareLink(space.slug),
    enabled: open && savedVisibility === 'public',
    gcTime: 0,
  });
  const hasLink = shareLink.data?.has_share_link ?? space.hasShareLink;
  const token = shareLink.data?.share_token;
  const linkUrl = open && token ? `${TTR_URL}/${locale}/wiki/s#${token}` : null;

  const update = useMutation({
    mutationFn: (payload: {
      visibility?: WikiSpaceVisibility;
      share_link?: boolean;
    }) => client.updateSpace(space.slug, payload),
    onSuccess: async (result, payload) => {
      setSavedVisibility(result.space.visibility);
      await queryClient.cancelQueries({ queryKey: shareLinkKey });
      if (
        payload.share_link !== undefined ||
        result.space.visibility !== 'public'
      ) {
        queryClient.setQueryData(shareLinkKey, {
          has_share_link: result.space.has_share_link,
          share_token: result.share_token,
        });
      }
      if (
        result.space.visibility === 'public' &&
        payload.share_link === undefined
      )
        void queryClient.invalidateQueries({ queryKey: shareLinkKey });
      await queryClient.invalidateQueries({ queryKey: wikiKeys.spaces(wsId) });
      router.refresh();
      if (payload.visibility !== undefined) toast.success(t('saved'));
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
              allowPublic
              disabled={update.isPending}
              idPrefix="wiki-share-visibility"
              onChange={setVisibility}
              value={visibility}
            />
            <div className="flex justify-end">
              <Button
                disabled={update.isPending || visibility === savedVisibility}
                onClick={() => update.mutate({ visibility })}
              >
                {t('save')}
              </Button>
            </div>
            {savedVisibility === 'public' && (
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
                ) : shareLink.isPending && !shareLink.isError ? (
                  <LoadingRegion srLabel={t('link_loading')}>
                    <SkeletonLine barClassName="w-48" />
                  </LoadingRegion>
                ) : (
                  <p
                    className="text-muted-foreground text-sm"
                    id="wiki-share-link"
                  >
                    {shareLink.isError
                      ? t('link_load_failed')
                      : hasLink
                        ? t('link_active')
                        : t('link_none')}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {shareLink.isError && (
                    <Button
                      onClick={() => void shareLink.refetch()}
                      size="sm"
                      variant="outline"
                    >
                      {t('link_retry')}
                    </Button>
                  )}
                  <Button
                    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                    className="gap-2"
                    disabled={
                      update.isPending ||
                      shareLink.isPending ||
                      shareLink.isError
                    }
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
