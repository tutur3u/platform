'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserCog } from '@tuturuuu/icons';
import {
  type AdminAccessGrantView,
  type ListAdminAccessGrantsResponse,
  listAdminAccessGrants,
  revokeAdminAccessGrant,
} from '@tuturuuu/internal-api/infrastructure';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Empty } from '@tuturuuu/ui/empty';
import { toast } from '@tuturuuu/ui/sonner';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import { ADMIN_ACCESS_GRANTS_QUERY_KEY } from './query-keys';

type GrantStatus = 'active' | 'expired' | 'revoked';

function grantStatus(grant: AdminAccessGrantView, now: Date): GrantStatus {
  if (grant.revokedAt) return 'revoked';
  if (grant.expiresAt && Date.parse(grant.expiresAt) <= now.getTime())
    return 'expired';
  return 'active';
}

function GrantRow({
  grant,
  now,
  onRevoke,
  revoking,
}: {
  grant: AdminAccessGrantView;
  now: Date;
  onRevoke?: () => void;
  revoking: boolean;
}) {
  const t = useTranslations('admin-access');
  const format = useFormatter();
  const status = grantStatus(grant, now);
  const date = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: 'medium' });

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 md:px-5">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all font-medium text-sm">{grant.email}</span>
          <Badge size="sm" variant="secondary">
            {t(`roles.${grant.role}`)}
          </Badge>
          <Badge size="sm" variant="outline">
            {grant.canWrite ? t('grants.can_edit') : t('grants.read_only')}
          </Badge>
          {!grant.linked && status === 'active' && (
            <Badge size="sm" variant="warning">
              {t('grants.pending')}
            </Badge>
          )}
        </div>
        <p className="text-muted-foreground text-sm">
          {grant.sections.map((section) => t(`sections.${section}`)).join(', ')}
        </p>
        <p className="text-muted-foreground text-sm">
          {status === 'revoked' && grant.revokedAt
            ? t('grants.revoked_on', { date: date(grant.revokedAt) })
            : status === 'expired' && grant.expiresAt
              ? t('grants.expired_on', { date: date(grant.expiresAt) })
              : grant.expiresAt
                ? t('grants.ends_on', { date: date(grant.expiresAt) })
                : t('grants.no_end')}
        </p>
      </div>
      {onRevoke && (
        <Button
          disabled={revoking}
          onClick={onRevoke}
          size="sm"
          type="button"
          variant="destructive"
        >
          {t('grants.revoke')}
        </Button>
      )}
    </li>
  );
}

export function GrantsList({
  initialData,
}: {
  initialData: ListAdminAccessGrantsResponse | null;
}) {
  const t = useTranslations('admin-access');
  const now = useNow({ updateInterval: 60_000 });
  const queryClient = useQueryClient();
  const query = useQuery({
    initialData: initialData ?? undefined,
    queryFn: () => listAdminAccessGrants(),
    queryKey: ADMIN_ACCESS_GRANTS_QUERY_KEY,
  });
  const revoke = useMutation({
    mutationFn: (grant: AdminAccessGrantView) =>
      revokeAdminAccessGrant(grant.id),
    onError: () => toast.error(t('grants.revoke_failed')),
    onSuccess: (_, grant) => {
      toast.success(t('grants.revoked_toast', { email: grant.email }));
      void queryClient.invalidateQueries({
        queryKey: ADMIN_ACCESS_GRANTS_QUERY_KEY,
      });
    },
  });

  if (query.isError && !query.data) {
    return (
      <SettingsSection title={t('grants.title')}>
        <SettingsSectionMessage
          action={
            <Button onClick={() => void query.refetch()} size="sm">
              {t('retry')}
            </Button>
          }
          role="alert"
          tone="error"
        >
          {t('grants.load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );
  }

  const grants = query.data?.grants ?? [];
  const active = grants.filter((grant) => grantStatus(grant, now) === 'active');
  const past = grants.filter((grant) => grantStatus(grant, now) !== 'active');

  return (
    <>
      <SettingsSection title={t('grants.title')}>
        {active.length === 0 ? (
          <Empty
            compact
            description={t('grants.empty_description')}
            icon={UserCog}
            title={t('grants.empty_title')}
          />
        ) : (
          <ul className="divide-y divide-border">
            {active.map((grant) => (
              <GrantRow
                grant={grant}
                key={grant.id}
                now={now}
                onRevoke={() => revoke.mutate(grant)}
                revoking={revoke.isPending && revoke.variables?.id === grant.id}
              />
            ))}
          </ul>
        )}
      </SettingsSection>
      {past.length > 0 && (
        <SettingsSection title={t('grants.history')}>
          <ul className="divide-y divide-border">
            {past.map((grant) => (
              <GrantRow
                grant={grant}
                key={grant.id}
                now={now}
                revoking={false}
              />
            ))}
          </ul>
        </SettingsSection>
      )}
    </>
  );
}
