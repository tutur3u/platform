import { FileText, Globe2, Video } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { Link } from '@/i18n/routing';
import type { DocsListItem } from '../_lib/queries';
import { DocumentActionsMenu } from './document-actions-menu';
import { DocsOwnerAvatar } from './docs-owner-avatar';
import { DocsSourceBadges } from './docs-source-badges';
import type { DocumentMeta } from './use-document-meta';

/** One doc as a dense row: title and preview, then source, owner and time. */
export function DocsRow({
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
    <li className="group/row relative flex items-start gap-3 px-4 py-3 transition-colors has-focus-visible:bg-muted/60 has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset hover:bg-muted/50 md:items-center md:px-5">
      <span
        aria-hidden
        className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground md:mt-0"
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            data-docs-item
            href={`/${wsId}/${document.id}`}
            className={cn(
              'truncate font-medium text-foreground text-sm after:absolute after:inset-0 focus-visible:outline-none',
              meta.derivedTitle && 'text-foreground/90'
            )}
          >
            {meta.title}
          </Link>
          <DocsSourceBadges
            source={meta.source}
            isPublic={document.is_public === true}
            phoneHidden
          />
        </div>
        {meta.preview && (
          <p className="mt-0.5 line-clamp-1 text-muted-foreground text-sm">
            {meta.preview}
          </p>
        )}
        <p className="mt-1 flex items-center gap-2 text-muted-foreground text-xs md:hidden">
          {document.is_public && (
            <Globe2 aria-hidden className="size-3.5 shrink-0 sm:hidden" />
          )}
          {meta.ownerName && <span className="truncate">{meta.ownerName}</span>}
          <time dateTime={meta.editedIso} suppressHydrationWarning>
            {meta.edited}
          </time>
        </p>
      </div>
      <div className="hidden w-40 shrink-0 items-center gap-2 md:flex">
        {meta.ownerName && (
          <>
            <DocsOwnerAvatar name={meta.ownerInitialsName ?? meta.ownerName} />
            <span className="truncate text-muted-foreground text-sm">
              {meta.ownerName}
            </span>
          </>
        )}
      </div>
      <time
        className="hidden w-36 shrink-0 whitespace-nowrap text-right text-muted-foreground text-sm tabular-nums md:block"
        dateTime={meta.editedIso}
        suppressHydrationWarning
      >
        {meta.edited}
      </time>
      <DocumentActionsMenu
        wsId={wsId}
        documentId={document.id}
        name={meta.title}
      />
    </li>
  );
}
