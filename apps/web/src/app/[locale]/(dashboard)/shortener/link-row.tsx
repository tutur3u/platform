'use client';

import {
  BarChart3,
  Copy,
  Ellipsis,
  ExternalLink,
  Pencil,
  ShieldCheck,
  Trash2,
} from '@tuturuuu/icons';
import type { ShortenerLink } from '@tuturuuu/internal-api/shortener-manager';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { DeleteLinkDialog } from './delete-link-dialog';
import { LinkDetailsDialog } from './link-details-dialog';
import { LinkFormDialog } from './link-form-dialog';
import { shortLinkUrl } from './use-shortener-links';

type OpenDialog = 'none' | 'details' | 'edit' | 'delete';

export function LinkRow({ link }: { link: ShortenerLink }) {
  const t = useTranslations('shortener-manager');
  const format = useFormatter();
  const [dialog, setDialog] = useState<OpenDialog>('none');
  const url = shortLinkUrl(link.slug);
  const expired =
    link.expires_at !== null && Date.parse(link.expires_at) <= Date.now();
  const close = (open: boolean) => {
    if (!open) setDialog('none');
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copy_failed'));
    }
  };

  return (
    <li className="flex items-center gap-3 px-4 py-3 md:px-5">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="truncate font-medium text-sm hover:underline"
            onClick={() => setDialog('details')}
          >
            {url.replace('https://', '')}
          </button>
          {link.protected && (
            <Badge variant="secondary" size="sm">
              <ShieldCheck className="size-3" aria-hidden />
              {t('badges.protected')}
            </Badge>
          )}
          {expired && (
            <Badge variant="warning" size="sm">
              {t('badges.expired')}
            </Badge>
          )}
        </div>
        <p className="truncate text-muted-foreground text-sm">
          {link.title ? `${link.title} · ${link.link}` : link.link}
        </p>
      </div>
      <time
        dateTime={link.created_at}
        className="hidden shrink-0 text-muted-foreground text-xs md:block"
      >
        {format.dateTime(new Date(link.created_at), { dateStyle: 'medium' })}
      </time>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('actions_for', { slug: link.slug })}
          >
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={copy}>
            <Copy /> {t('copy')}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={link.link} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> {t('open_destination')}
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('details')}>
            <BarChart3 /> {t('details')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('edit')}>
            <Pencil /> {t('edit')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setDialog('delete')}
          >
            <Trash2 /> {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {dialog === 'details' && (
        <LinkDetailsDialog link={link} open onOpenChange={close} />
      )}
      {dialog === 'edit' && (
        <LinkFormDialog
          mode={{ kind: 'edit', link }}
          open
          onOpenChange={close}
        />
      )}
      {dialog === 'delete' && (
        <DeleteLinkDialog link={link} open onOpenChange={close} />
      )}
    </li>
  );
}
