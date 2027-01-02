import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import type { ReactElement, ReactNode } from 'react';
import { moods, wordsFor } from '../amounts';

export const LEVELS = [1, 2, 3, 4, 5] as const;

/** What a mood is called, such as "Good". */
export const levelWord = (level: number, language: string) =>
  wordsFor(language)[moods[level - 1] ?? 'mood3'];

const DOTS = 'M8.7 9.5v.1M15.3 9.5v.1';
/** From very low to very good. The square around it is the head. */
const FACES = [
  <>
    <path d="M7.2 8.9l2.7-1.5M16.8 8.9l-2.7-1.5M7.5 17.2c1-2.3 2.6-3.4 4.5-3.4s3.5 1.1 4.5 3.4" />
    <path d="M8.7 11v.1M15.3 11v.1" strokeWidth="2.6" />
  </>,
  <>
    <path d="M8.3 16.3c1-1.1 2.2-1.6 3.7-1.6s2.7.5 3.7 1.6" />
    <path d={DOTS} strokeWidth="2.6" />
  </>,
  <>
    <path d="M8.3 15.5h7.4" />
    <path d={DOTS} strokeWidth="2.6" />
  </>,
  <>
    <path d="M7.8 14c1 1.7 2.4 2.5 4.2 2.5s3.2-.8 4.2-2.5" />
    <path d={DOTS} strokeWidth="2.6" />
  </>,
  <>
    <path d="M7.3 9.7c.4-1 .9-1.4 1.5-1.4s1.1.4 1.5 1.4M13.7 9.7c.4-1 .9-1.4 1.5-1.4s1.1.4 1.5 1.4" />
    <path d="M7 13.3h10c-.4 3-2.3 4.7-5 4.7s-4.6-1.7-5-4.7z" fill="currentColor" />
  </>,
];

/**
 * A mood as a coloured face, each with another mouth. What it means is said next to it. Without a mood the place is
 * open. The colour is that of the number in the middle of its level.
 */
export function MoodTile({ level, className }: { level?: number | undefined; className?: string }) {
  const face = level ? FACES[level - 1] : undefined;
  return (
    <span
      aria-hidden="true"
      data-mood={face && level ? level * 2 - 1 : undefined}
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-lg border',
        face ? 'border-foreground/15' : 'border-muted-foreground/50 border-dashed',
        className,
      )}
    >
      {face && (
        <svg
          viewBox="4 4.8 16 16"
          className="size-3/4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {face}
        </svg>
      )}
    </span>
  );
}

/**
 * What something means, for the pointer and for the keyboard. It goes at once: a tooltip that is opened again while it
 * still fades out closes itself.
 */
export function Hint({ children, says }: { children: ReactElement; says: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" className="data-[state=closed]:animate-none!">
        {says}
      </TooltipContent>
    </Tooltip>
  );
}
