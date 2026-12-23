'use client';

import { linkQuizSetModules } from '@tuturuuu/internal-api/education';
import type { WorkspaceCourseModule } from '@tuturuuu/types';
import { toast } from '@tuturuuu/ui/hooks/use-toast';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useClassRefusal } from '@/lib/use-class-refusal';
import { Filter } from '../../../../users/filters';

export function QuizsetModuleLinker({
  wsId,
  setId,
  data,
}: {
  wsId: string;
  setId: string;
  data: (Partial<WorkspaceCourseModule> & {
    selected?: boolean;
  })[];
}) {
  const router = useRouter();
  const t = useTranslations();
  const explainRefusal = useClassRefusal();

  const onSet = async (moduleIds: string[]) => {
    try {
      await linkQuizSetModules(wsId, setId, moduleIds);
      router.refresh();
    } catch (error) {
      toast({
        title: t('common.error'),
        description:
          explainRefusal(error) ??
          (error instanceof Error ? error.message : String(error)),
      });
    }
  };

  return (
    <Filter
      title={t('ws-quiz-sets.link-modules')}
      options={data.map((module) => ({
        label: module.name!,
        value: module.id!,
        checked: module.selected,
        disabled: module.selected,
      }))}
      onSet={onSet}
      hideSelected
    />
  );
}
