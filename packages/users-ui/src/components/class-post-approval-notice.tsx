'use client';

import { CONTACTS_EDUCATION_EXTRAS } from '@tuturuuu/users-core/lib/education-extras';
import { useTranslations } from 'next-intl';

/** Tells the approver of a result that its pending class post goes out too. */
export function ClassPostApprovalNotice() {
  const t = useTranslations('approvals');
  if (!CONTACTS_EDUCATION_EXTRAS) return null;
  return (
    <p className="text-muted-foreground text-xs">
      {t('actions.approvesClassPost')}
    </p>
  );
}
