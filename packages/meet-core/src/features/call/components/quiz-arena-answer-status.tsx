'use client';

import {
  CircleCheck,
  Hourglass,
  Lock,
  Mic,
  MousePointerClick,
  Users,
  Zap,
} from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ArenaAnswerStatus } from '../lib/quiz-arena-answer-status';

const ICONS = {
  waiting_host: Hourglass,
  wager: Zap,
  final_waiting: Hourglass,
  final_missed: Lock,
  buzz_in: Zap,
  buzz_waiting: Hourglass,
  your_turn: MousePointerClick,
  answer_aloud: Mic,
  buzz_done: CircleCheck,
  buzz_locked: Lock,
  answer_now: MousePointerClick,
  answered: CircleCheck,
  locked: Lock,
  expired: Hourglass,
  closed: Lock,
} satisfies Record<ArenaAnswerStatus['kind'], unknown>;

/** States where the player can act now, drawn in the primary tone. */
const ACTIONABLE = new Set<ArenaAnswerStatus['kind']>([
  'wager',
  'buzz_in',
  'your_turn',
  'answer_aloud',
  'answer_now',
]);

/** One line naming what a player can do, or what they are waiting for. */
export function QuizArenaAnswerStatus({
  status,
}: {
  status: ArenaAnswerStatus;
}) {
  const t = useTranslations('meet.call.quizArena.answer_status');
  const Icon = ICONS[status.kind];
  const done = status.kind === 'answered' || status.kind === 'buzz_done';
  const text =
    status.kind === 'buzz_waiting'
      ? t('buzz_waiting', { position: status.position })
      : (status.kind === 'answer_now' || status.kind === 'answered') &&
          status.team
        ? t(`${status.kind}_team`)
        : t(status.kind);
  return (
    <p
      role="status"
      aria-live="polite"
      data-testid="quiz-arena-answer-status"
      data-status={status.kind}
      className={cn(
        'flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 font-bold text-sm',
        ACTIONABLE.has(status.kind)
          ? 'bg-primary/10 text-primary'
          : done
            ? 'bg-dynamic-green/10 text-dynamic-green'
            : 'bg-muted text-muted-foreground'
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{text}</span>
      {status.kind === 'answer_now' && status.team && (
        <Users aria-hidden className="size-4 shrink-0" />
      )}
    </p>
  );
}
