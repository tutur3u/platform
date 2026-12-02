'use client';

import { LockKeyhole } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { MeetAiRefusalState } from '../../meet-ai-refusal/meet-ai-refusal-state';
import { meetAiRefusalFromError } from '../../meet-ai-refusal/refusal-from-error';
import type { MeetAiRefusal } from '../../meet-ai-refusal/refusal-types';
import { MiraAvatar } from './mira-profile';

export type AssistantFailureNotice =
  | 'room_unavailable'
  | 'consent_pending'
  | 'search_credits_unavailable'
  | 'search_grounding_unavailable'
  | 'search_private_detail'
  | 'search_rate_limited'
  | 'search_unavailable'
  | 'search_withheld'
  | { refusal: MeetAiRefusal };

const NOTICE_MESSAGES = {
  room_unavailable: 'assistant_private_only',
  consent_pending: 'assistant_consent_pending',
  search_credits_unavailable: 'assistant_search_credits_unavailable',
  search_grounding_unavailable: 'assistant_search_grounding_unavailable',
  search_private_detail: 'assistant_search_private_detail',
  search_rate_limited: 'assistant_search_rate_limited',
  search_unavailable: 'assistant_search_unavailable',
  search_withheld: 'assistant_search_withheld',
} as const;

/**
 * A room consent refusal means someone still needs to choose Continue, and
 * a bare 403 means room @mira is off while Private Mira may still answer.
 * Every other refusal renders through the shared presenter.
 */
export function assistantFailureNotice(error: unknown): AssistantFailureNotice {
  const record =
    error && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : {};
  // Room consent waits on someone choosing Continue, not on this viewer.
  if (
    record.code === 'MIRA_ROOM_CONSENT_REQUIRED' ||
    record.code === 'consent_required'
  )
    return 'consent_pending';
  if (record.status === 403 && record.code === undefined)
    return 'room_unavailable';
  return { refusal: meetAiRefusalFromError(error) };
}

/** The room chat message shown when @mira was refused. */
export function ChatAssistantNotice({
  notice,
  meetingId,
  wsId,
  onOpenPrivateMira,
  onRetry,
  onFixed,
}: {
  notice: AssistantFailureNotice;
  meetingId?: string;
  wsId?: string;
  onOpenPrivateMira?: () => void;
  /** Repeats the ask for the same chat message, which keys the request. */
  onRetry?: () => void;
  /** Runs once when Mira is enabled in place after a workspace or consent refusal. */
  onFixed?: () => void;
}) {
  const t = useTranslations('meet.call');
  if (typeof notice === 'object')
    return (
      <div className="mt-3">
        <MeetAiRefusalState
          refusal={notice.refusal}
          meetingId={meetingId}
          wsId={wsId}
          onRetry={onRetry && (() => onRetry())}
          onFixed={onFixed}
        />
      </div>
    );
  return (
    <div
      role="alert"
      className="mt-3 flex items-start gap-2 rounded-xl border p-3 text-sm"
    >
      <MiraAvatar size={20} />
      <p className="min-w-0 flex-1">{t(NOTICE_MESSAGES[notice])}</p>
      {notice === 'room_unavailable' && onOpenPrivateMira && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onOpenPrivateMira}
        >
          <LockKeyhole className="size-4" />
          {t('personal_chat')}
        </Button>
      )}
    </div>
  );
}
