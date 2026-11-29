'use client';

import { useMutation } from '@tanstack/react-query';
import { Download, Share2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { WikiShareSpace } from './wiki-page-actions';
import { combineWikiExport, downloadText, wikiClient } from './wiki-queries';
import { WikiShareDialog } from './wiki-share-dialog';

export function WikiSpaceActions({
  wsId,
  space,
  canManage,
}: {
  wsId: string;
  space: WikiShareSpace;
  canManage: boolean;
}) {
  const t = useTranslations('wiki.space');
  const [sharing, setSharing] = useState(false);
  const exportSpace = useMutation({
    mutationFn: async () => {
      const client = wikiClient(wsId);
      const files: { name: string; content: string }[] = [];
      let cursor: string | undefined;
      // Export pages are bounded per response; follow the cursor to the end.
      for (let page = 0; page < 100; page += 1) {
        const result = await client.exportPages(space.slug, cursor);
        files.push(...result.files);
        if (!result.next_cursor) return { files };
        cursor = result.next_cursor;
      }
      throw new Error('Wiki export did not finish');
    },
    onSuccess: ({ files }) =>
      downloadText(`${space.slug}.md`, combineWikiExport(files)),
    onError: () => toast.error(t('export_failed')),
  });

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        className="gap-2"
        disabled={exportSpace.isPending}
        onClick={() => exportSpace.mutate()}
        size="sm"
        variant="ghost"
      >
        <Download aria-hidden className="size-4" />
        {t('export')}
      </Button>
      {canManage && (
        <>
          <Button
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="gap-2"
            onClick={() => setSharing(true)}
            size="sm"
            variant="outline"
          >
            <Share2 aria-hidden className="size-4" />
            {t('share')}
          </Button>
          <WikiShareDialog
            onOpenChange={setSharing}
            open={sharing}
            space={space}
            wsId={wsId}
          />
        </>
      )}
    </div>
  );
}
