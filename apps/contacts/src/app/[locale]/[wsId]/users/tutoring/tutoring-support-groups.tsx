'use client';

import type { TutoringPolicy } from '@tuturuuu/internal-api/tutoring-policy';
import type { UserGroup } from '@tuturuuu/types/primitives/UserGroup';
import { Combobox } from '@tuturuuu/ui/custom/combobox';
import { useTranslations } from 'next-intl';

interface Props {
  /** Archived groups; offered so a centre can pick its legacy group. */
  archivedGroups?: UserGroup[];
  canConfigure: boolean;
  groups: UserGroup[];
  onChange: (next: Partial<TutoringPolicy>) => void;
  policy: TutoringPolicy;
}

export function TutoringSupportGroups({
  archivedGroups = [],
  canConfigure,
  groups,
  onChange,
  policy,
}: Props) {
  const t = useTranslations('ws-tutoring');
  const known = new Set(groups.map((group) => group.id));
  const archived = archivedGroups.filter((group) => !known.has(group.id));
  const archivedIds = new Set(archived.map((group) => group.id));
  // A deleted group stays listed by id so it can still be removed.
  const options = [
    ...groups.map((group) => ({
      label: group.name || group.id,
      value: group.id,
    })),
    ...archived.map((group) => ({
      label: `${group.name || group.id} (${t('policy_support_group_archived')})`,
      value: group.id,
    })),
    ...policy.supportGroupIds
      .filter((id) => !known.has(id) && !archivedIds.has(id))
      .map((id) => ({ label: id, value: id })),
  ];
  // The queue skips archived groups, so picking one alone lists nobody.
  const selectsArchived = policy.supportGroupIds.some((id) =>
    archivedIds.has(id)
  );

  return (
    <section className="space-y-2">
      <div>
        <h3 className="font-medium">{t('policy_support_groups')}</h3>
        <p className="text-muted-foreground text-sm">
          {t('policy_support_groups_description')}
        </p>
      </div>
      <Combobox
        ariaLabel={t('policy_support_groups')}
        disabled={!canConfigure}
        emptyText={t('no_groups')}
        mode="multiple"
        onChange={(value) => onChange({ supportGroupIds: value as string[] })}
        options={options}
        placeholder={t('policy_select_support_groups')}
        searchPlaceholder={t('search_groups')}
        selected={policy.supportGroupIds}
      />
      {selectsArchived ? (
        <p className="text-dynamic-orange text-sm" role="alert">
          {t('policy_support_groups_archived_warning')}
        </p>
      ) : null}
    </section>
  );
}
