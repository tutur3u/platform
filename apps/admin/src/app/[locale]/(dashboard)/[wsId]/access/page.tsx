import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { authorizeAdminAccessManager } from '@/lib/admin-access/manager';
import {
  loadAdminAccessAuditPage,
  loadAdminAccessGrantViews,
} from '@/lib/admin-access/views';
import { AuditLog } from './audit-log';
import { GrantForm } from './grant-form';
import { GrantsList } from './grants-list';

async function orNull<T>(load: () => Promise<T>) {
  try {
    return await load();
  } catch (error) {
    console.error('Admin access page data unavailable', error);
    return null;
  }
}

// Managers grant, revoke and read the audit log; grantees holding the
// audit_logs section read the audit log only.
export default async function AdminAccessPage() {
  await connection();
  const access = await authorizeAdminSection({
    mode: 'read',
    root: () => authorizeAdminAccessManager(),
    section: 'audit_logs',
  });
  if (!access.ok) notFound();
  const manager = access.via === 'root';

  const [t, grants, audit] = await Promise.all([
    getTranslations('admin-access'),
    manager ? orNull(loadAdminAccessGrantViews) : Promise.resolve(null),
    orNull(() => loadAdminAccessAuditPage()),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
      {manager && <GrantForm />}
      {manager && <GrantsList initialData={grants} />}
      <AuditLog initialData={audit} />
    </div>
  );
}
