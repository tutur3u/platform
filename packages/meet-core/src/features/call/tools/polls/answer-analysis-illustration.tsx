'use client';

import { ArrowDown, ArrowRight, RefreshCw } from '@tuturuuu/icons';
import type { PollAnalysis } from '@tuturuuu/realtime/meet/room-polls';
import { cn } from '@tuturuuu/utils/format';
import { Fragment } from 'react';

type Illustration = NonNullable<PollAnalysis['illustration']>;

/**
 * Mira's sketch of the key idea: a flow of steps, two or more ideas side by
 * side, or a cycle that returns to its start. Built from labelled tiles, so
 * it reads in both themes and at narrow widths.
 */
export function AnswerAnalysisIllustration({
  illustration,
}: {
  illustration: Illustration;
}) {
  const { title, kind, nodes } = illustration;
  const tile =
    'min-w-0 wrap-break-word rounded-lg border bg-card px-3 py-2 text-center text-xs font-medium';
  return (
    <figure className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
      <figcaption className="font-medium text-xs">{title}</figcaption>
      {kind === 'compare' ? (
        <div
          className={cn(
            'grid grid-cols-2 gap-2',
            nodes.length % 3 === 0 && '@sm:grid-cols-3'
          )}
        >
          {nodes.map((node) => (
            <div key={node} className={cn(tile, 'py-4')}>
              {node}
            </div>
          ))}
        </div>
      ) : (
        <ol className="flex flex-col items-stretch gap-1 @sm:flex-row @sm:flex-wrap @sm:items-center">
          {nodes.map((node, index) => (
            <Fragment key={node}>
              <li className={tile}>{node}</li>
              {index < nodes.length - 1 && (
                <li
                  aria-hidden
                  className="flex justify-center text-muted-foreground"
                >
                  <ArrowDown className="size-4 @sm:hidden" />
                  <ArrowRight className="hidden size-4 @sm:block" />
                </li>
              )}
            </Fragment>
          ))}
          {kind === 'cycle' && (
            <li
              aria-hidden
              className="flex justify-center text-muted-foreground"
            >
              <RefreshCw className="size-4" />
            </li>
          )}
        </ol>
      )}
    </figure>
  );
}
