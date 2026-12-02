'use client';

import { Check, LinkIcon } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export function generateCanonicalMeetUrl(
  planId: string,
  planBaseUrl = 'https://tuturuuu.com/meet/plans'
) {
  return `${planBaseUrl.replace(/\/$/u, '')}/${encodeURIComponent(planId)}`;
}

export default function CopyLinkButton({
  url,
  className,
  variant = 'default',
}: {
  url: string;
  className?: string;
  variant?: 'default' | 'outline';
}) {
  const t = useTranslations('meet-together-plan-details');
  const [copied, setCopied] = useState(false);

  return (
    <Button
      className={className}
      variant={variant}
      disabled={!url}
      onClick={async () => {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? <Check /> : <LinkIcon />}
      <span aria-live="polite">{copied ? t('copied') : t('copy_link')}</span>
    </Button>
  );
}
