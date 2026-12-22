import { ChevronRight } from '@tuturuuu/icons/lucide';
import { fromJson, type JsonValue, type TreeNode } from '@visual-json/core';
import { useMemo, useState } from 'react';
import { useI18n } from '../i18n';

const PAGE_SIZE = 50;

/** Read-only view over visual-json's tree, with native disclosure and localized labels. */
export function VisualJson({ value }: { value: unknown }) {
  const { t } = useI18n();
  const root = useMemo(() => fromJson((value ?? null) as JsonValue).root, [value]);
  return (
    <div className="min-w-0 overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs" aria-label={t('json.tree')}>
      <JsonNode node={root} root />
    </div>
  );
}

function JsonNode({ node, root = false }: { node: TreeNode; root?: boolean }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(root);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const key = !root && <><span className="text-foreground">{JSON.stringify(node.key)}</span>{': '}</>;
  if (node.type !== 'array' && node.type !== 'object') {
    return (
      <div className="min-w-0 break-words pl-4">
        {key}<span className={node.type === 'string' ? 'text-success' : 'text-info'}>{JSON.stringify(node.value)}</span>
      </div>
    );
  }
  const opening = node.type === 'array' ? '[' : '{';
  const closing = node.type === 'array' ? ']' : '}';
  return (
    <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="group flex cursor-pointer list-none items-baseline gap-1 rounded px-0.5 py-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
        <ChevronRight aria-hidden="true" className="size-3 shrink-0 self-center group-open:rotate-90" />
        <span className="min-w-0 break-words">
          {key}{opening}{!expanded || !node.children.length ? closing : ''}
          <span className="ml-2 text-muted-foreground">{t('json.children', { n: node.children.length })}</span>
        </span>
      </summary>
      {expanded && node.children.length > 0 && (
        <div className="ml-3 space-y-1 border-l pl-2">
          {node.children.slice(0, limit).map((child) => <JsonNode key={child.id} node={child} />)}
          {node.children.length > limit && (
            <button type="button" className="text-muted-foreground underline" onClick={() => setLimit((value) => value + PAGE_SIZE)}>
              {t('json.more')}
            </button>
          )}
          <span>{closing}</span>
        </div>
      )}
    </details>
  );
}
