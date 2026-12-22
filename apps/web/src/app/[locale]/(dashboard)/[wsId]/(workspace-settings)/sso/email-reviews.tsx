'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  approveSsoEmail,
  type SsoClientDetail,
  type SsoEmailReview,
} from '@tuturuuu/internal-api/sso';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { SsoMutationError } from './mutation-error';
import { ssoKey } from './query-key';

/** Named people who cannot sign in until a manager checks their address. */
export function EmailReviews({
  wsId,
  clientId,
  detail,
  refreshing,
}: {
  wsId: string;
  clientId: string;
  detail: Pick<SsoClientDetail, 'emailReviews' | 'members'>;
  refreshing: boolean;
}) {
  const t = useTranslations('workspace-sso');
  const cache = useQueryClient();
  const approve = useMutation({
    mutationFn: (review: SsoEmailReview & { currentEmail: string }) =>
      approveSsoEmail(wsId, clientId, {
        userId: review.userId,
        expectedRevision: review.revision,
        email: review.currentEmail,
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ssoKey(wsId) }),
  });
  if (detail.emailReviews.length === 0) return null;
  return (
    <section className="space-y-3" aria-labelledby="sso-email-reviews">
      <h2 id="sso-email-reviews" className="font-semibold">
        {t('emailReviews')}
      </h2>
      <p className="text-muted-foreground text-sm">{t('emailReviewsHelp')}</p>
      <SsoMutationError error={approve.error} />
      <ul className="space-y-2">
        {detail.emailReviews.map((review) => {
          const { currentEmail } = review;
          const name =
            detail.members.find((member) => member.userId === review.userId)
              ?.displayName ?? review.userId;
          return (
            <li
              key={review.userId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
            >
              <div className="min-w-0">
                <p>{name}</p>
                <p className="break-words text-muted-foreground text-sm">
                  {t('emailChange', {
                    from: review.approvedEmail ?? t('notSet'),
                    to: currentEmail ?? t('notSet'),
                  })}
                </p>
              </div>
              {review.approvable && currentEmail ? (
                <Button
                  variant="outline"
                  aria-label={t('approveEmailNamed', { name })}
                  disabled={approve.isPending || refreshing}
                  onClick={() => approve.mutate({ ...review, currentEmail })}
                >
                  {t('approveEmail')}
                </Button>
              ) : (
                <p className="text-sm">{t('emailNotApprovable')}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
