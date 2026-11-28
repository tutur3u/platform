import { createFileRoute } from '@tanstack/react-router';
import { ExploreHallView } from '../components/explore/ExploreHallView.tsx';
import { WorldsHubView } from '../components/hub/WorldsHubView.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';

export const Route = createFileRoute('/')({ component: HomeRoute });

export type HomePageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
};

/** The hub with consolidation on; the EduFest hall viewer otherwise. */
export function HomePage({ locale, consolidationEnabled }: HomePageProps) {
  return consolidationEnabled ? (
    <WorldsHubView locale={locale} />
  ) : (
    <ExploreHallView locale={locale} />
  );
}

function HomeRoute() {
  return (
    <HomePage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
    />
  );
}
