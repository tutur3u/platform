'use client';

import { Check } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

function Face({
  label,
  text,
  back = false,
  known,
}: {
  label: string;
  text?: string;
  back?: boolean;
  known: boolean;
}) {
  const t = useTranslations('meet.call.live_activities.flashcards');
  return (
    <div
      aria-hidden="true"
      className={cn(
        'col-start-1 row-start-1 grid min-h-56 grid-rows-[auto_1fr] gap-3 rounded-3xl border p-5 shadow-sm backface-hidden @min-[480px]:min-h-72 @min-[480px]:p-8',
        back ? 'rotate-y-180 border-primary/30 bg-muted' : 'bg-card'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
          {label}
        </span>
        {known && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary text-xs">
            <Check className="size-3" />
            {t('known')}
          </span>
        )}
      </div>
      <p className="wrap-break-word self-center text-balance text-center font-semibold text-2xl leading-snug @min-[480px]:text-4xl">
        {text}
      </p>
    </div>
  );
}

/**
 * One flashcard with a front and a back that turns over in 3D. With reduced
 * motion it switches sides at once. The faces are drawn for sighted people;
 * a polite status reads out the side on show whenever it changes. When this
 * person may turn it, the whole card is the Flip button.
 */
export function FlashcardCard({
  front,
  back,
  showBack,
  known,
  onFlip,
}: {
  front: string;
  back?: string;
  showBack: boolean;
  known: boolean;
  /** Present when this person may turn the card. */
  onFlip?: () => void;
}) {
  const t = useTranslations('meet.call.live_activities.flashcards');
  const turn = cn(
    'relative grid w-full text-left transition-transform duration-500 ease-out transform-3d motion-reduce:transition-none',
    showBack && 'rotate-y-180'
  );
  const faces = (
    <>
      <Face label={t('front')} text={front} known={known} />
      <Face label={t('back')} text={back} back known={known} />
    </>
  );
  return (
    <div className="mx-auto w-full max-w-2xl perspective-distant">
      <p aria-atomic="true" aria-live="polite" className="sr-only">
        {showBack ? `${t('back')}: ${back}` : `${t('front')}: ${front}`}
      </p>
      {onFlip ? (
        <button
          aria-label={t('flip')}
          aria-pressed={showBack}
          className={cn(
            turn,
            'cursor-pointer rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
          )}
          data-side={showBack ? 'back' : 'front'}
          data-testid="flashcard"
          onClick={onFlip}
          type="button"
        >
          {faces}
        </button>
      ) : (
        <div
          className={turn}
          data-side={showBack ? 'back' : 'front'}
          data-testid="flashcard"
        >
          {faces}
        </div>
      )}
    </div>
  );
}
