import { cn } from '@tuturuuu/utils/format';
import { useId } from 'react';
import type { SlidesSpeakerNotesLabels } from './types';

export interface SlidesSpeakerNotesProps {
  notes: string | undefined;
  labels: SlidesSpeakerNotesLabels;
  /** Larger type for reading at a distance while presenting. */
  size?: 'default' | 'large';
  className?: string;
}

/**
 * Speaker notes for one slide. Notes are edited in the deck source after the
 * `<!-- notes -->` line, so this surface only displays them.
 */
export function SlidesSpeakerNotes({
  notes,
  labels,
  size = 'default',
  className,
}: SlidesSpeakerNotesProps) {
  const headingId = useId();
  const text = notes?.trim();

  return (
    <section
      aria-labelledby={headingId}
      className={cn('flex min-h-0 flex-col gap-2', className)}
    >
      <h2 id={headingId} className="font-medium text-sm">
        {labels.label}
      </h2>
      <div
        className={cn(
          'min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 px-4 py-3',
          size === 'large'
            ? 'text-lg leading-relaxed'
            : 'text-sm leading-relaxed'
        )}
      >
        {text ? text : <p className="text-muted-foreground">{labels.empty}</p>}
      </div>
    </section>
  );
}
