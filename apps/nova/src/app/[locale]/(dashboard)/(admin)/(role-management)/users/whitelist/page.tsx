import { ArrowLeft } from '@tuturuuu/icons';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { Button } from '@tuturuuu/ui/button';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { Separator } from '@tuturuuu/ui/separator';
import { escapeLikePattern } from '@tuturuuu/utils/search-helper';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { CustomDataTable } from '@/components/custom-data-table';
import { requireNovaRoleManager } from '@/lib/challenge-management-auth';
import {
  firstParam,
  isPastLastRow,
  type ListSearchParam,
  parseListPage,
} from '@/lib/list-query';
import WhitelistEmailClient from './whitelist-client-page';
import { getNovaRoleColumns } from './whitelist-columns';

type WhitelistSearchParams = Partial<
  Record<'q' | 'page' | 'pageSize', ListSearchParam>
>;

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<WhitelistSearchParams>;
}

export default async function WhitelistManagement({
  params,
  searchParams,
}: Props) {
  await requireNovaRoleManager();

  const t = await getTranslations();
  const { wsId } = await params;
  const { emails, count } = await getWhitelist(await searchParams);

  return (
    <div className="p-4 md:p-8">
      <Link href={`/users`}>
        <Button variant="outline" className="flex items-center gap-2">
          <ArrowLeft className="h-4 w-4" />
          <span>Back to User Management</span>
        </Button>
      </Link>
      <div className="mt-4">
        <FeatureSummary
          pluralTitle={t('ws-ai-whitelist-emails.plural')}
          singularTitle={t('ws-ai-whitelist-emails.singular')}
          description={t('ws-ai-whitelist-emails.description')}
          createTitle={t('ws-ai-whitelist-emails.create')}
          createDescription={t('ws-ai-whitelist-emails.create_description')}
          form={<WhitelistEmailClient wsId={wsId} />}
        />
      </div>
      <Separator className="my-4" />

      <CustomDataTable
        data={emails}
        columnGenerator={getNovaRoleColumns}
        count={count}
      />
    </div>
  );
}

async function getWhitelist(params: WhitelistSearchParams) {
  const sbAdmin = await createAdminClient({ noCookie: true });
  const q = firstParam(params.q);
  const { page, pageSize } = parseListPage(params);
  const start = (page - 1) * pageSize;

  let query = sbAdmin
    .from('platform_email_roles')
    .select('email, enabled, created_at', { count: 'exact' })
    .order('created_at', { ascending: false })
    .order('email');
  if (q) query = query.ilike('email', `%${escapeLikePattern(q)}%`);

  const { data, error, count } = await query.range(start, start + pageSize - 1);
  if (isPastLastRow(error)) return { emails: [], count: 0 };
  if (error) throw error;
  return { emails: data ?? [], count: count ?? 0 };
}
