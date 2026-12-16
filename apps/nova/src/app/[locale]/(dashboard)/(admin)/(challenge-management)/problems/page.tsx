import { Plus } from '@tuturuuu/icons';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { Button } from '@tuturuuu/ui/button';
import { Separator } from '@tuturuuu/ui/separator';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { CustomDataTable } from '@/components/custom-data-table';
import { requireNovaAppSessionUser } from '@/lib/app-session';
import { resolveNovaCatalogActor } from '@/lib/challenge-catalog-access';
import { getProblemColumns } from './columns';
import CreateProblemDialog from './createProblemDialog';
import {
  getManagedChallenges,
  getManagedProblems,
  managedChallengeIds,
  parseProblemQuery,
  type ProblemSearchParams,
} from './data';
import ChallengeFilter from './filter';
import ProblemCardSkeleton from './ProblemCardSkeleton';

interface Props {
  searchParams: Promise<ProblemSearchParams>;
}

export default async function Page({ searchParams }: Props) {
  // Pages render beside their layouts, so the role check belongs here too:
  // the admin client below bypasses row-level security.
  const user = await requireNovaAppSessionUser();
  const sbAdmin = await createAdminClient({ noCookie: true });
  const actor = await resolveNovaCatalogActor({ sbAdmin, user });
  if (actor.kind === 'denied') redirect('/not-whitelisted');
  if (actor.kind === 'participant') redirect('/home');

  const t = await getTranslations('nova');
  const query = parseProblemQuery(await searchParams);
  const { challengeId } = query;
  const managed = managedChallengeIds(actor);
  const [challenges, { problems, count }] = await Promise.all([
    getManagedChallenges(sbAdmin, managed),
    getManagedProblems(sbAdmin, managed, query),
  ]);

  return (
    <div className="container mx-auto p-6">
      <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-center md:justify-between md:gap-0">
        <h1 className="font-bold text-3xl">{t('problems')}</h1>
        <CreateProblemDialog
          trigger={
            <Button className="gap-2">
              <Plus className="h-4 w-4" />
              {t('create-problem')}
            </Button>
          }
        />
      </div>

      <div className="mb-4">
        <ChallengeFilter
          challenges={challenges}
          initialChallengeId={challengeId}
        />
      </div>

      <Separator className="my-4" />

      <Suspense fallback={<ProblemCardSkeleton />}>
        <CustomDataTable
          data={problems}
          columnGenerator={getProblemColumns}
          count={count}
          defaultVisibility={{
            id: false,
            created_at: false,
          }}
          extraData={{ filteredChallengeId: challengeId }}
        />
      </Suspense>
    </div>
  );
}
