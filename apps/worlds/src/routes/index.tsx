import { createFileRoute } from '@tanstack/react-router';
import { FeaturedHall } from '../components/hub/FeaturedHall.tsx';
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

export function HomePage({ locale, consolidationEnabled }: HomePageProps) {
  return (
    <div className="space-y-8">
      <FeaturedHall locale={locale} />
      {consolidationEnabled && <WorldsHubView locale={locale} />}
    </div>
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
