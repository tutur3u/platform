import { useCopy } from '../../i18n';
import type { ProjectHomeViewModel } from '../../lib/view-model';
import { ResearchPage } from '../shell/research-page';
import { IdeasCard } from './ideas-card';
import { Journey } from './journey';
import { NextStepHero } from './next-step-hero';
import { QualityCard } from './quality-card';

export function HomeView({
  home,
  params,
}: {
  home: ProjectHomeViewModel;
  params: { locale: string; wsId: string; projectId: string };
}) {
  const { m } = useCopy();

  return (
    <ResearchPage
      eyebrow={m.nav.project_kind}
      title={home.project.name}
      description={home.project.description ?? m.app.description}
    >
      <NextStepHero step={home.nextStep} params={params} />
      <Journey journey={home.journey} />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <IdeasCard ideas={home.ideas} total={home.ideasTotal} params={params} />
        <QualityCard quality={home.quality} params={params} />
      </div>
    </ResearchPage>
  );
}
