'use client';

import { cn } from '@tuturuuu/utils/format';
import {
  diffWikiLines,
  summarizeWikiDiff,
  type WikiDiffLine,
} from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button } from '../button';

type Row =
  | { kind: 'line'; line: WikiDiffLine }
  | { kind: 'gap'; start: number; lines: WikiDiffLine[] };

/** Collapses unchanged runs longer than `2 * context` into expandable gaps. */
export function groupWikiDiff(lines: readonly WikiDiffLine[], context = 3) {
  const rows: Row[] = [];
  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.kind !== 'same') {
      rows.push({ kind: 'line', line: lines[index]! });
      index += 1;
      continue;
    }
    let end = index;
    while (end < lines.length && lines[end]?.kind === 'same') end += 1;
    const run = lines.slice(index, end);
    const head = index === 0 ? 0 : context;
    const tail = end === lines.length ? 0 : context;
    if (run.length > head + tail + 1) {
      for (const line of run.slice(0, head)) rows.push({ kind: 'line', line });
      rows.push({
        kind: 'gap',
        start: index + head,
        lines: run.slice(head, run.length - tail),
      });
      for (const line of run.slice(run.length - tail))
        rows.push({ kind: 'line', line });
    } else for (const line of run) rows.push({ kind: 'line', line });
    index = end;
  }
  return rows;
}

const lineStyles: Record<WikiDiffLine['kind'], string> = {
  same: '',
  added: 'bg-success/10 text-foreground',
  removed: 'bg-destructive/10 text-foreground',
};
const markers: Record<WikiDiffLine['kind'], string> = {
  same: ' ',
  added: '+',
  removed: '-',
};

function DiffLine({ line }: { line: WikiDiffLine }) {
  return (
    <div className={cn('flex min-w-max', lineStyles[line.kind])}>
      <span className="w-10 shrink-0 select-none pe-2 text-right text-muted-foreground">
        {line.kind === 'added' ? '' : line.before}
      </span>
      <span className="w-10 shrink-0 select-none pe-2 text-right text-muted-foreground">
        {line.kind === 'removed' ? '' : line.after}
      </span>
      <span
        aria-hidden
        className={cn(
          'w-4 shrink-0 select-none',
          line.kind === 'added' && 'text-success',
          line.kind === 'removed' && 'text-destructive'
        )}
      >
        {markers[line.kind]}
      </span>
      <span className="sr-only">{line.kind}</span>
      <span className="whitespace-pre pe-4">{line.text || ' '}</span>
    </div>
  );
}

export function WikiDiffView({
  before,
  after,
  className,
}: {
  before: string;
  after: string;
  className?: string;
}) {
  const t = useTranslations('wiki.history');
  const lines = useMemo(() => diffWikiLines(before, after), [before, after]);
  const rows = useMemo(() => groupWikiDiff(lines), [lines]);
  const summary = summarizeWikiDiff(lines);
  const [opened, setOpened] = useState<Set<number>>(() => new Set());

  return (
    <div className={cn('overflow-hidden rounded-lg border', className)}>
      <div className="flex items-center gap-3 border-b bg-muted/50 px-3 py-2 text-xs">
        <span className="font-medium text-success">
          {t('lines_added', { count: summary.added })}
        </span>
        <span className="font-medium text-destructive">
          {t('lines_removed', { count: summary.removed })}
        </span>
      </div>
      {summary.added + summary.removed === 0 ? (
        <p className="px-3 py-6 text-center text-muted-foreground text-sm">
          {t('no_changes')}
        </p>
      ) : (
        <div className="overflow-x-auto py-1 font-mono text-xs leading-5">
          {rows.map((row, index) =>
            row.kind === 'line' ? (
              <DiffLine key={index} line={row.line} />
            ) : opened.has(row.start) ? (
              row.lines.map((line, offset) => (
                <DiffLine key={`${index}-${offset}`} line={line} />
              ))
            ) : (
              <Button
                className="h-7 w-full justify-start rounded-none bg-muted/40 px-3 font-mono text-muted-foreground text-xs"
                key={index}
                onClick={() =>
                  setOpened((current) => new Set(current).add(row.start))
                }
                variant="ghost"
              >
                {t('show_unchanged', { count: row.lines.length })}
              </Button>
            )
          )}
        </div>
      )}
    </div>
  );
}
