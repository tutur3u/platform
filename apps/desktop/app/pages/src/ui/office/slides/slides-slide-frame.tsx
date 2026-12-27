import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';

export interface SlidesSlideFrameProps {
  children: ReactNode;
  className?: string;
}

/** 16:9 slide surface that clips rendered content to the slide bounds. */
export function SlidesSlideFrame({
  children,
  className,
}: SlidesSlideFrameProps) {
  return (
    <div
      className={cn(
        'relative aspect-video w-full overflow-hidden rounded-lg bg-card text-card-foreground ring-1 ring-border',
        className
      )}
    >
      {children}
    </div>
  );
}
