import { Check, CheckCheck, CircleAlert, Clock } from '@tuturuuu/icons/lucide';
import { type ReactNode, useEffect, useState } from 'react';
import { stageName } from '../../../../../src/shared/lumen-activity';
import { useI18n } from '../../i18n';
import { dateLocale, showDate } from '../../lib/dates';
import { AppLogo } from '../apps/app-logo';
import type { Turn } from './types';
import type { Pending } from './use-answer';

/**
 * Where a message is. `delivered`: Lumen has taken it. `read`: the model has
 * begun with it. Never more than what was really reported.
 */
export type Sent = 'sending' | 'delivered' | 'read' | 'unanswered';
export function sentOf({ run, far, failed }: Pending): Sent {
  if (failed && failed !== 'cancelled') return 'unanswered';
  if (far?.read || far?.text) return 'read';
  return run || far?.change ? 'delivered' : 'sending';
}

/** An answer is saved when it is complete, and it knows how long it took. */
export function askedAt({ createdAt, stages }: Turn): number | undefined {
  const end = stages?.at(-1);
  return typeof end === 'object' &&
    stageName(end) === 'complete' &&
    end.elapsedMs !== undefined
    ? createdAt - end.elapsedMs
    : undefined;
}

/** Only the clock: the day stands above the messages, and in the title. */
export function TimeOfDay({ at, className }: { at: number; className?: string }) {
  const { language } = useI18n();
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={showDate(at, language, 'minutes')}
      className={className}
    >
      {new Intl.DateTimeFormat(dateLocale(language), {
        hour: '2-digit',
        minute: '2-digit',
      }).format(at)}
    </time>
  );
}

const icons = {
  sending: Clock,
  delivered: Check,
  read: CheckCheck,
  unanswered: CircleAlert,
};

/** Under the last message of the person. */
export function SentLine({ is, at }: { is: Sent; at?: number }) {
  const { t } = useI18n();
  const Icon = icons[is];
  return (
    <p className="chat-sent" data-is={is}>
      {at !== undefined && <TimeOfDay at={at} />}
      <span key={is}>
        <Icon aria-hidden="true" />
        {t(`chat.app.${is}`)}
      </span>
    </p>
  );
}

/** Mira's side: what was used, then the bubble with the picture beside its end, then what can be done with it. */
export function FromMira({
  above,
  children,
  under,
}: {
  above?: ReactNode;
  children?: ReactNode;
  under?: ReactNode;
}) {
  return (
    <div className="chat-mira">
      {above}
      {children && <AppLogo app="lumen" className="chat-face" />}
      {children}
      {under}
    </div>
  );
}

export const Dots = () => (
  <div className="chat-answer chat-dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </div>
);

/** A model that is already in memory begins sooner than this. */
const WAKES_MS = 1_200;

/** Says why nothing happens yet, once it takes a moment. */
export function Waking({ model }: { model: string }) {
  const { t } = useI18n();
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), WAKES_MS);
    return () => clearTimeout(timer);
  }, []);
  return isLong ? (
    <p className="chat-doing">{t('chat.app.waking', { model })}</p>
  ) : null;
}
