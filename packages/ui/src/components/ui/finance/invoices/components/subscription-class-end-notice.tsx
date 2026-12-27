import { AlertTriangle } from '@tuturuuu/icons';
import { getConfiguredContactsApiBaseUrl } from '@tuturuuu/internal-api/client';
import { useLocale, useTranslations } from 'next-intl';

export function SubscriptionNoProducts() {
  const t = useTranslations();
  return (
    <div className="flex items-start gap-2 rounded-lg border border-dynamic-yellow/30 bg-dynamic-yellow/10 p-3 text-dynamic-yellow text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-medium">{t('ws-invoices.month_unpaid')}</p>
        <p className="text-muted-foreground">
          {t('ws-invoices.no_products_to_invoice')}
        </p>
      </div>
    </div>
  );
}

export function SubscriptionClassEndNotices({
  wsId,
  groups,
  selected,
  endDates,
  editableGroupIds,
}: {
  wsId: string;
  groups: Array<{
    workspace_user_groups: { id: string; name: string | null } | null;
  }>;
  selected: string[];
  endDates?: Record<string, string>;
  editableGroupIds?: string[];
}) {
  const t = useTranslations();
  if (!endDates) return null;
  return groups.map(({ workspace_user_groups: group }) => {
    if (!group || !selected.includes(group.id)) return null;
    const endDate = endDates[group.id];
    return endDate ? (
      <SubscriptionClassEndNotice
        key={group.id}
        wsId={wsId}
        groupId={group.id}
        name={group.name || t('ws-invoices.no_name')}
        endDate={endDate}
        canEdit={editableGroupIds?.includes(group.id) === true}
      />
    ) : null;
  });
}

function SubscriptionClassEndNotice({
  wsId,
  groupId,
  name,
  endDate,
  canEdit,
}: {
  wsId: string;
  groupId: string;
  name: string;
  endDate: string;
  canEdit: boolean;
}) {
  const t = useTranslations('ws-invoices');
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${endDate}T00:00:00Z`));

  return (
    <p role="status" className="rounded-lg border bg-muted p-3 text-sm">
      {t('class_end_notice', { name, date })}
      {canEdit && (
        <>
          {' '}
          <a
            className="font-medium underline underline-offset-4"
            href={`${getConfiguredContactsApiBaseUrl()}/${encodeURIComponent(wsId)}/users/groups/${encodeURIComponent(groupId)}/schedule`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('class_settings', { name })}
          </a>
        </>
      )}
    </p>
  );
}
