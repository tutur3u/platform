import { createFileRoute, useRouter } from '@tanstack/react-router';
import {
  type LabsAccessStatus,
  WorldsLabsAccessRequestView,
} from '../components/labs/WorldsLabsAccessRequestView.tsx';
import { labsHref } from '../components/labs/surface-copy.ts';
import { withWorldsLocale } from '../components/shell/paths.ts';
import { WorldsFlagGate } from '../components/shell/WorldsFlagGate.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';
import { worldsData } from '../lib/worlds-data.ts';

export const Route = createFileRoute('/labs/request-access')({
  ssr: false,
  loader: ({ context }) =>
    context.consolidationEnabled ? worldsData().getLabsAccess() : null,
  component: LabsAccessRoute,
});

export type LabsAccessPageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  status: LabsAccessStatus | null;
  onSubmit: (note: string) => Promise<void>;
  onRefresh: () => Promise<void>;
};

export function LabsAccessPage({
  locale,
  consolidationEnabled,
  status,
  onSubmit,
  onRefresh,
}: LabsAccessPageProps) {
  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {status && (
        <WorldsLabsAccessRequestView
          status={status}
          locale={locale}
          onSubmit={onSubmit}
          onRefresh={onRefresh}
          labsHref={withWorldsLocale(labsHref, locale)}
        />
      )}
    </WorldsFlagGate>
  );
}

function LabsAccessRoute() {
  const router = useRouter();
  return (
    <LabsAccessPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      status={Route.useLoaderData()}
      onSubmit={async (note) => {
        await worldsData().requestLabsAccess(note);
        await router.invalidate();
      }}
      onRefresh={() => router.invalidate()}
    />
  );
}
