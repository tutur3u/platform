import Link from 'next/link';
import { DocsOwnerAvatar, DocsSourceBadges, DocsTypeIcon } from './docs-parts';
import { DocumentActionsMenu } from './document-actions-menu';
import type { DocsListItem } from './queries';
import type { DocumentMeta } from './use-document-meta';

export type DocsItemProps = {
  wsId: string;
  href: string;
  document: DocsListItem;
  meta: DocumentMeta;
  showOwner: boolean;
};

/** One doc as a row: type, title and preview, then owner and edit time. */
export function DocsRow({
  wsId,
  href,
  document,
  meta,
  showOwner,
}: DocsItemProps) {
  return (
    <li className="group/row relative flex min-h-13 items-center gap-3 px-4 py-3 transition-colors has-focus-visible:bg-accent hover:bg-accent/60 md:px-5">
      <DocsTypeIcon source={meta.source} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            data-docs-item
            href={href}
            className="truncate rounded-sm font-semibold text-foreground text-sm after:absolute after:inset-0 focus-visible:outline-none"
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
        <p className="mt-0.5 flex min-w-0 items-center gap-1 text-muted-foreground text-xs md:hidden">
          {showOwner && meta.ownerName && (
            <>
              <span className="truncate">{meta.ownerName}</span>
              <span aria-hidden>·</span>
            </>
          )}
          <time
            className="shrink-0"
            dateTime={meta.editedIso}
            suppressHydrationWarning
          >
            {meta.edited}
          </time>
        </p>
      </div>
      {showOwner && (
        <div className="hidden w-40 shrink-0 items-center gap-2 md:flex">
          {meta.ownerName && (
            <>
              <DocsOwnerAvatar
                name={meta.ownerInitialsName ?? meta.ownerName}
              />
              <span className="truncate text-muted-foreground text-sm">
                {meta.ownerName}
              </span>
            </>
          )}
        </div>
      )}
      <time
        className="hidden w-36 shrink-0 whitespace-nowrap text-right text-muted-foreground text-sm tabular-nums md:block"
        dateTime={meta.editedIso}
        suppressHydrationWarning
      >
        {meta.edited}
      </time>
      <DocumentActionsMenu
        wsId={wsId}
        href={href}
        documentId={document.id}
        title={meta.title}
        name={meta.name}
      />
    </li>
  );
}
