import { getTranslations } from 'next-intl/server';
import { WorkspaceFeatureForbiddenGate } from '@/components/feature-gate/workspace-feature-gate';

/** Shown to members who may not check attendance. */
export default async function AttendanceNoAccess() {
  const t = await getTranslations('ws-user-attendance');
  return (
    <WorkspaceFeatureForbiddenGate
      description={t('no_access_description')}
      title={t('no_access_title')}
    />
  );
}
