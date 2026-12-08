'use client';

import { ArrowLeftRight, ExternalLink, FolderOpen, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { findWorkspaceItemAdapter } from './adapters';
import type { WorkspaceItemCard as Card } from './types';

/** Only an absolute http(s) link from the server is ever opened. */
export function safeWorkspaceItemHref(href: string) {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * The shared item as this viewer may see it: the full card links to the item
 * in its own app in a new tab; anything else is the generic card, with no
 * title, workspace or link. Host controls show only when passed.
 */
export function WorkspaceItemCard({
  card,
  controls,
}: {
  card: Card | undefined;
  controls?: { onSwitch: () => void; onClose: () => void };
}) {
  const t = useTranslations('meet.call.workspace_items');
  const href =
    card?.access === 'full' ? safeWorkspaceItemHref(card.href) : null;
  const full = card?.access === 'full' && href ? card : null;
  const Icon = (full && findWorkspaceItemAdapter(full.app)?.icon) || FolderOpen;

  return (
    <section
      aria-label={full ? full.title : t('generic_title')}
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
    >
      <div className="flex min-w-0 items-start gap-3">
        <div
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
        >
          <Icon className="size-5" />
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="truncate font-medium">
            {full ? full.title : t('generic_title')}
          </p>
          {full && (
            <p className="truncate text-muted-foreground text-sm">
              {t('card_source', {
                app: t(`apps.${full.app}`),
                kind: t(`kinds.${full.itemKind}`),
              })}
            </p>
          )}
        </div>
      </div>
      {(full || controls) && (
        <div className="flex flex-wrap gap-2">
          {full && href && (
            <Button asChild size="sm">
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                {t('open')}
              </a>
            </Button>
          )}
          {controls && (
            <>
              <Button size="sm" variant="outline" onClick={controls.onSwitch}>
                <ArrowLeftRight className="size-4" />
                {t('switch')}
              </Button>
              <Button size="sm" variant="ghost" onClick={controls.onClose}>
                <X className="size-4" />
                {t('close_item')}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
