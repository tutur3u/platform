import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { authorizeAdminAccessManager } from '@/lib/admin-access/manager';
import { CanaryAccessPanel } from './canary-access-panel';

// Only who may change Admin access opens this page. The route behind it checks
// the person again on every request.
export default async function CanaryAccessPage() {
  await connection();
  if (process.env.DESKTOP_CANARY_ACCESS_ENABLED !== 'true') notFound();
  const access = await authorizeAdminAccessManager();
  if (!access.ok) notFound();

  const t = await getTranslations('canary-access');
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
      <CanaryAccessPanel />
    </div>
  );
}
