import { FileText, Video } from '@tuturuuu/icons';
import { Link } from '@/i18n/routing';
import type { DocsListItem } from '../_lib/queries';
import { DocumentActionsMenu } from './document-actions-menu';
import { DocsOwnerAvatar } from './docs-owner-avatar';
import { DocsSourceBadges } from './docs-source-badges';
import type { DocumentMeta } from './use-document-meta';

/** One doc as a card: a page-like preview above its title and owner. */
export function DocsGridCard({
  wsId,
  document,
  meta,
}: {
  wsId: string;
  document: DocsListItem;
  meta: DocumentMeta;
}) {
  const Icon = meta.source === 'meeting' ? Video : FileText;
  return (
    <li className="group/card relative flex flex-col overflow-hidden rounded-xl border bg-card shadow-elevation-1 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring hover:border-foreground/20">
      <div className="h-28 border-b bg-muted/40 px-4 pt-4">
        {meta.preview ? (
          <p className="line-clamp-4 text-muted-foreground text-xs leading-relaxed">
            {meta.preview}
          </p>
        ) : (
          <Icon aria-hidden className="size-5 text-muted-foreground/60" />
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex min-w-0 items-start gap-2">
          <Link
            data-docs-item
            href={`/${wsId}/${document.id}`}
            className="line-clamp-2 flex-1 font-medium text-foreground text-sm after:absolute after:inset-0 focus-visible:outline-none"
          >
            {meta.title}
          </Link>
          <DocumentActionsMenu
            wsId={wsId}
            documentId={document.id}
            name={meta.title}
          />
        </div>
        <DocsSourceBadges
          source={meta.source}
          isPublic={document.is_public === true}
        />
        <div className="mt-auto flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
          {meta.ownerName && (
            <DocsOwnerAvatar name={meta.ownerInitialsName ?? meta.ownerName} />
          )}
          <span className="truncate">{meta.ownerName}</span>
          <time
            className="ml-auto shrink-0"
            dateTime={meta.editedIso}
            suppressHydrationWarning
          >
            {meta.edited}
          </time>
        </div>
      </div>
    </li>
  );
}
