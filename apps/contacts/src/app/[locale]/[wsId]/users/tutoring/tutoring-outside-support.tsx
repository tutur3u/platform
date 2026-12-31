'use client';

import type { TutoringQueueItem } from '@tuturuuu/internal-api';
import type { TutoringPolicy } from '@tuturuuu/internal-api/tutoring-policy';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { cloneElement, type ReactElement } from 'react';
import { supportGroupHint } from './tutoring-support-group-hint';

type SupportPolicy = Pick<TutoringPolicy, 'supportGroupIds' | 'tutorGroupIds'>;

/**
 * Whether a flagged comment put this learner on the queue although they are in
 * no needs-tutoring group. Answers no unless every configured group is known
 * to be active, because members of a skipped group look like outsiders.
 */
export function isOutsideSupportGroup(
  item: TutoringQueueItem,
  policy: SupportPolicy,
  activeGroupIds: readonly string[] | null
) {
  if (!activeGroupIds) return false;
  if (supportGroupHint(policy.supportGroupIds, activeGroupIds) !== null)
    return false;
  // Rows without a flagged comment come from absences or from the group.
  if (item.support_group || !item.feedback_created_at) return false;
  // The queue sets `support_group` on a member's classes only, not on a
  // comment written in a needs-tutoring or tutor group itself.
  const groupId = item.group_id.toLowerCase();
  // Nor does it set `support_group` for a class that is no longer active.
  if (!activeGroupIds.some((id) => id.toLowerCase() === groupId)) return false;
  return ![...policy.supportGroupIds, ...policy.tutorGroupIds].some(
    (id) => id.toLowerCase() === groupId
  );
}

/** Tints the row; the label beside the name says the same in words. */
export function outsideSupportRow(row: ReactElement) {
  const element = row as ReactElement<{ className?: string }>;
  return cloneElement(element, {
    className: cn(
      element.props.className,
      'bg-dynamic-pink/10 hover:bg-dynamic-pink/15'
    ),
  });
}

export function OutsideSupportLabel() {
  const t = useTranslations('ws-tutoring');

  return (
    <span className="mt-1 inline-flex w-fit rounded-md border border-dynamic-pink/25 bg-dynamic-pink/10 px-2 py-0.5 font-semibold text-dynamic-pink text-xs">
      {t('queue_outside_support_group')}
    </span>
  );
}
