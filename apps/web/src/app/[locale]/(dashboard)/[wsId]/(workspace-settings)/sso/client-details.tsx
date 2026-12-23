'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getSsoClientDetail,
  type SsoAssignmentInput,
  setSsoAssignment,
} from '@tuturuuu/internal-api/sso';
import { Button } from '@tuturuuu/ui/button';
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonList,
} from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { EmailReviews } from './email-reviews';
import { SsoMutationError } from './mutation-error';
import { PublicSetup } from './public-setup';
import { ssoKey } from './query-key';
import { SigningKeys } from './signing-keys';

type MessageKey = Parameters<
  ReturnType<typeof useTranslations<'workspace-sso'>>
>[0];

function auditEventKey(eventType: string): MessageKey {
  switch (eventType) {
    case 'assignment.updated':
      return 'events.assignment_updated';
    case 'client.created':
      return 'events.client_created';
    case 'client.updated':
      return 'events.client_updated';
    case 'consent.approved':
      return 'events.consent_approved';
    case 'consent.denied':
      return 'events.consent_denied';
    case 'consent.remembered':
      return 'events.consent_remembered';
    case 'email.approved':
      return 'events.email_approved';
    case 'key.registered':
      return 'events.key_registered';
    case 'key.promoted':
      return 'events.key_promoted';
    case 'key.retired':
      return 'events.key_retired';
    case 'key.revoked':
      return 'events.key_revoked';
    case 'issuance.failed':
      return 'events.issuance_failed';
    case 'issuance.signed':
      return 'events.issuance_signed';
    case 'transaction.consumed':
      return 'events.transaction_consumed';
    case 'transaction.created':
      return 'events.transaction_created';
    default:
      return 'events.unknown';
  }
}

export function ClientDetails({
  wsId,
  clientId,
}: {
  wsId: string;
  clientId: string;
}) {
  const t = useTranslations('workspace-sso');
  const cache = useQueryClient();
  const detail = useQuery({
    queryKey: [...ssoKey(wsId), clientId],
    queryFn: () => getSsoClientDetail(wsId, clientId),
    retry: false,
  });
  const assignment = useMutation({
    mutationFn: (input: SsoAssignmentInput) =>
      setSsoAssignment(wsId, clientId, input),
    onSuccess: () => cache.invalidateQueries({ queryKey: ssoKey(wsId) }),
  });
  if (detail.isPending)
    return (
      <LoadingRegion className="space-y-6" srLabel={t('loading')}>
        <SkeletonCard lines={3} />
        <SkeletonList rows={3} withAvatar={false} withTrailing />
      </LoadingRegion>
    );
  if (detail.isError)
    return (
      <div role="alert">
        {t('loadError')}{' '}
        <Button variant="outline" onClick={() => detail.refetch()}>
          {t('refresh')}
        </Button>
      </div>
    );
  return (
    <div className="space-y-6">
      <PublicSetup detail={detail.data} />
      <SigningKeys
        wsId={wsId}
        clientId={clientId}
        keys={detail.data.keys}
        refreshing={detail.isFetching}
      />
      <EmailReviews
        wsId={wsId}
        clientId={clientId}
        detail={detail.data}
        refreshing={detail.isFetching}
      />
      <section className="space-y-3" aria-labelledby="sso-assignments">
        <h2 id="sso-assignments" className="font-semibold">
          {t('assignments')}
        </h2>
        <p className="text-muted-foreground text-sm">{t('assignmentsHelp')}</p>
        <SsoMutationError error={assignment.error} />
        {detail.data.members.length === 0 && <p>{t('noMembers')}</p>}
        <ul className="space-y-2">
          {detail.data.members.map(({ email, ...member }) => (
            <li
              key={member.userId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
            >
              <div>
                <p>{member.displayName ?? member.userId}</p>
                {email && <p className="break-all text-sm">{email}</p>}
                <p className="text-muted-foreground text-sm">
                  {t(member.active ? 'assigned' : 'unassigned')}
                </p>
              </div>
              {member.active || email ? (
                <Button
                  variant="outline"
                  aria-label={t(member.active ? 'revokeNamed' : 'assignNamed', {
                    name: member.displayName ?? member.userId,
                  })}
                  disabled={assignment.isPending || detail.isFetching}
                  onClick={() => {
                    const person = {
                      userId: member.userId,
                      expectedRevision: member.revision,
                    };
                    if (member.active)
                      assignment.mutate({ ...person, active: false });
                    else if (email)
                      assignment.mutate({ ...person, active: true, email });
                  }}
                >
                  {t(member.active ? 'revoke' : 'assign')}
                </Button>
              ) : (
                <p className="text-sm">{t('noConfirmedEmail')}</p>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-3" aria-labelledby="sso-audit">
        <h2 id="sso-audit" className="font-semibold">
          {t('audit')}
        </h2>
        <p className="text-muted-foreground text-sm">{t('auditHelp')}</p>
        {detail.data.audit.length === 0 ? (
          <p>{t('noAudit')}</p>
        ) : (
          <ul className="space-y-2">
            {detail.data.audit.map((event) => (
              <li key={event.id} className="rounded-md border p-3 text-sm">
                <p>{t(auditEventKey(event.eventType))}</p>
                <time dateTime={event.createdAt}>{event.createdAt}</time>
                <p>{t('revision', { revision: event.revision })}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
