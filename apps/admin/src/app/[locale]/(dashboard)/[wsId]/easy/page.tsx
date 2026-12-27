import {
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { partners, readEnvironment } from '@/lib/easy';
import { readLinks } from '@/lib/easy-links';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { EasyOverview } from './overview';

export default async function EasyPage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  if (resolveWorkspaceId((await params).wsId) !== ROOT_WORKSPACE_ID) notFound();
  const access = await authorizeInfrastructureAdminRequest(
    'manage_workspace_roles'
  );
  if (
    !access.ok ||
    !access.permissions?.containsPermission('view_infrastructure')
  ) {
    notFound();
  }

  const t = await getTranslations('easy');
  const snapshot = await readLinks(access.user.id);
  const environments = await Promise.all(
    partners.map(async (partner) => {
      const link =
        typeof snapshot === 'string'
          ? undefined
          : snapshot.links.find((row) => row.partner === partner);
      return {
        partner,
        state: await readEnvironment(access.sbAdmin, partner, link),
      };
    })
  );
  return (
    <EasyOverview environments={environments} snapshot={snapshot} t={t} />
  );
}
