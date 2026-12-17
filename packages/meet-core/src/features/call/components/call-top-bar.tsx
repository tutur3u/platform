'use client';

import { RefreshCw, WifiOff } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import {
  getSignalingRecovery,
  type MeetSignalingStatus,
} from '../lib/signaling';
import { MeetingActionHint } from './meeting-action-hint';
import {
  topBarIconClass,
  topBarIndicatorClass,
  topBarPillClass,
} from './top-bar-button';

/**
 * Minimal signaling status: nothing while connected, a quiet labelled icon
 * while signaling is still recovering on its own (`connecting` or
 * `reconnecting`), and a single refresh action only once recovery is
 * exhausted (`error`) or the server ended the call (`closed`).
 */
export function CallTopBarConnection({
  status,
  onRetry,
}: {
  status: MeetSignalingStatus;
  onRetry: () => void;
}) {
  const t = useTranslations('meet.call');
  if (status === 'open') return null;
  if (getSignalingRecovery(status) !== 'exhausted')
    return (
      <MeetingActionHint label={t('reconnecting')}>
        <output
          aria-label={t('reconnecting')}
          aria-live="polite"
          className={topBarIndicatorClass}
          tabIndex={0}
        >
          <WifiOff
            aria-hidden="true"
            className={`${topBarIconClass} motion-safe:animate-pulse`}
          />
        </output>
      </MeetingActionHint>
    );
  return (
    <MeetingActionHint label={t('join_error_title')}>
      <button
        aria-label={`${t('join_error_title')}. ${t('connection_refresh')}`}
        className={`${topBarPillClass} text-xs`}
        onClick={onRetry}
        type="button"
      >
        <RefreshCw aria-hidden="true" className={topBarIconClass} />
        {/* The tooltip and name carry the word; the bar keeps its room. */}
        <span className="sr-only">{t('connection_refresh')}</span>
      </button>
    </MeetingActionHint>
  );
}
