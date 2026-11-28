'use client';

import { CircleCheck } from '@tuturuuu/icons/lucide-static';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useRef } from 'react';
import { AuthStateCard } from '../../../login/auth-state-card';
import { type ConsentCopy, countdownLabel } from './consent-model';

/**
 * The granted confirmation. Focus lands on Stay here so a keyboard or
 * screen-reader user can stop the automatic return; once stopped, focus
 * moves to Return to Upskii.
 */
export function DoneCard({
  copy,
  locale,
  onReturn,
  onStay,
  paused,
  remaining,
}: {
  copy: ConsentCopy;
  locale: string;
  onReturn: () => void;
  onStay: () => void;
  paused: boolean;
  remaining: number;
}) {
  const stayRef = useRef<HTMLButtonElement>(null);
  const returnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    (paused ? returnRef : stayRef).current?.focus();
  }, [paused]);

  return (
    <AuthStateCard
      description={
        paused
          ? copy.grantedDescription
          : countdownLabel(copy.countdown, locale, remaining)
      }
      illustration={
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-success/10 text-success">
          <CircleCheck aria-hidden className="size-7" />
        </span>
      }
      title={copy.successTitle}
      titleAs="h1"
    >
      <div className="grid grid-cols-2 gap-2.5">
        <Button
          className="h-12 font-bold"
          disabled={paused}
          onClick={onStay}
          ref={stayRef}
          variant="outline"
        >
          {copy.stay}
        </Button>
        <Button className="h-12 font-bold" onClick={onReturn} ref={returnRef}>
          {copy.returnNow}
        </Button>
      </div>
    </AuthStateCard>
  );
}
