import type { WikiPageSummary, WikiTreeNode } from '@tuturuuu/wiki-core/source';
import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import { edufestPrepHref } from '@/lib/workshops/edufest-prep';

interface Props {
  locale: string;
  tree: WikiTreeNode<WikiPageSummary>[];
  activePath: string | null;
  label: string;
}

/** Read-only page tree for the prep space (server-rendered links). */
export function PrepTree({ locale, tree, activePath, label }: Props) {
  return (
    <nav aria-label={label} className="text-sm">
      <TreeList
        locale={locale}
        nodes={tree}
        activePath={activePath}
        depth={0}
      />
    </nav>
  );
}

function TreeList({
  locale,
  nodes,
  activePath,
  depth,
}: {
  locale: string;
  nodes: WikiTreeNode<WikiPageSummary>[];
  activePath: string | null;
  depth: number;
}) {
  return (
    <ul className={cn('space-y-0.5', depth > 0 && 'mt-0.5 ml-3 border-l pl-2')}>
      {nodes.map((node) => {
        const active = node.path === activePath;
        return (
          <li key={node.id}>
            <Link
              href={edufestPrepHref(locale, node.path)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'block truncate rounded-md px-2 py-1.5 transition-colors',
                active
                  ? 'bg-primary/10 font-medium text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {node.title}
            </Link>
            {node.children.length > 0 && (
              <TreeList
                locale={locale}
                nodes={node.children}
                activePath={activePath}
                depth={depth + 1}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
