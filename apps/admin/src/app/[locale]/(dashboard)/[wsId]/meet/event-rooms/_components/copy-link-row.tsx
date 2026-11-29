'use client';

import { Check, Copy } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useCopyToClipboard } from '@tuturuuu/ui/hooks/use-copy-to-clipboard';
import { useTranslations } from 'next-intl';

export function CopyLinkRow({ label, url }: { label: string; url: string }) {
  const t = useTranslations('meet-event-rooms');
  const { isCopied, copyToClipboard } = useCopyToClipboard({});
  return (
    <div className="space-y-1">
      <p className="font-medium text-sm">{label}</p>
      <div className="flex items-center gap-2 rounded-md border bg-background py-1 pr-1 pl-3">
        <code className="min-w-0 flex-1 break-all text-sm">{url}</code>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('copy_link_named', { label })}
          onClick={() => copyToClipboard(url)}
        >
          {isCopied ? (
            <Check className="h-4 w-4" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
          {isCopied ? t('copied') : t('copy')}
        </Button>
      </div>
    </div>
  );
}
