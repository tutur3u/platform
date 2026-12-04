import { Card } from '@tuturuuu/ui/card';
import Link from 'next/link';
import { DocsOwnerAvatar, DocsSourceBadges, DocsTypeIcon } from './docs-parts';
import type { DocsItemProps } from './docs-row';
import { DocumentActionsMenu } from './document-actions-menu';

/** One doc as a card: a page-like preview above its title and owner. */
export function DocsGridCard({
  wsId,
  href,
  document,
  meta,
  showOwner,
}: DocsItemProps) {
  return (
    <li className="flex rounded-xl has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2">
      <Card className="group/card relative flex w-full flex-col overflow-hidden">
        <div className="h-28 bg-muted/60 px-4 pt-4">
          {meta.preview ? (
            <p className="line-clamp-4 text-muted-foreground text-xs leading-relaxed">
              {meta.preview}
            </p>
          ) : (
            <DocsTypeIcon source={meta.source} />
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 p-4">
          <div className="flex min-w-0 items-start gap-2">
            <Link
              data-docs-item
              href={href}
              className="line-clamp-2 flex-1 font-semibold text-foreground text-sm after:absolute after:inset-0 focus-visible:outline-none"
            >
              {meta.title}
            </Link>
            <DocumentActionsMenu
              wsId={wsId}
              href={href}
              documentId={document.id}
              title={meta.title}
              name={meta.name}
            />
          </div>
          <DocsSourceBadges
            source={meta.source}
            isPublic={document.is_public === true}
          />
          <div className="mt-auto flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
            {showOwner && meta.ownerName && (
              <>
                <DocsOwnerAvatar
                  name={meta.ownerInitialsName ?? meta.ownerName}
                />
                <span className="truncate">{meta.ownerName}</span>
              </>
            )}
            <time
              className="ml-auto shrink-0"
              dateTime={meta.editedIso}
              suppressHydrationWarning
            >
              {meta.edited}
            </time>
          </div>
        </div>
      </Card>
    </li>
  );
}
