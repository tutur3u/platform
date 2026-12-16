import { Mail } from '@tuturuuu/icons';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { Button } from '@tuturuuu/ui/button';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { Separator } from '@tuturuuu/ui/separator';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';
import { CustomDataTable } from '@/components/custom-data-table';
import { requireNovaRoleManager } from '@/lib/challenge-management-auth';
import { firstParam } from '@/lib/list-query';
import { getUserColumns } from './columns';
import { getNovaUsers, type UserSearchParams } from './data';
import EnabledFilter from './enabled-filter';
import RoleFilter from './role-filter';

interface Props {
  searchParams: Promise<UserSearchParams>;
}

export default async function UserManagement({ searchParams }: Props) {
  await requireNovaRoleManager();

  const locale = await getLocale();
  const params = await searchParams;
  const sbAdmin = await createAdminClient({ noCookie: true });
  const { users, count } = await getNovaUsers(sbAdmin, params);

  return (
    <div className="p-4 md:p-8">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <Link href={`/users/whitelist`}>
          <Button variant="outline" className="flex items-center gap-2">
            <Mail className="h-4 w-4" />
            <span>Manage Email Whitelist</span>
          </Button>
        </Link>

        <div className="flex flex-wrap items-center gap-4">
          <EnabledFilter currentEnabled={firstParam(params.enabled)} />
          <RoleFilter currentRole={firstParam(params.role)} />
        </div>
      </div>

      <div className="mt-4">
        <FeatureSummary
          pluralTitle="User Management"
          description="This page is for user management"
        />
      </div>
      <Separator className="my-4" />

      <CustomDataTable
        data={users}
        columnGenerator={getUserColumns}
        count={count}
        extraData={{ locale }}
        defaultVisibility={{
          id: false,
          created_at: false,
        }}
      />
    </div>
  );
}
