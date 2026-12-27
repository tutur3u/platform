import { createFileRoute, useRouter } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { labsHref, resolveLabsCopy } from '../components/labs/surface-copy.ts';
import {
  type LabsAccessStatus,
  WorldsLabsAccessRequestView,
} from '../components/labs/WorldsLabsAccessRequestView.tsx';
import { withWorldsLocale } from '../components/shell/paths.ts';
import { WorldsFlagGate } from '../components/shell/WorldsFlagGate.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';
import { worldsData } from '../lib/worlds-data.ts';

export type LabsAccessLoadResult =
  | { status: 'ready'; access: LabsAccessStatus }
  | { status: 'unavailable' };

export async function loadLabsAccess(): Promise<LabsAccessLoadResult> {
  try {
    return { status: 'ready', access: await worldsData().getLabsAccess() };
  } catch {
    return { status: 'unavailable' };
  }
}

export const Route = createFileRoute('/labs/request-access')({
  ssr: false,
  loader: ({ context }) =>
    context.consolidationEnabled ? loadLabsAccess() : null,
  component: LabsAccessRoute,
});

export type LabsAccessPageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  status: LabsAccessStatus | null;
  unavailable?: boolean;
  onSubmit: (note: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onRetry?: () => void;
};

export function LabsAccessPage({
  locale,
  consolidationEnabled,
  status,
  unavailable = false,
  onSubmit,
  onRefresh,
  onRetry,
}: LabsAccessPageProps) {
  const copy = resolveLabsCopy(locale);
  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {unavailable ? (
        <section className="mx-auto max-w-lg space-y-4 rounded-xl border border-border bg-card p-6">
          <h1 className="font-semibold text-xl tracking-tight">
            {copy.unavailableTitle}
          </h1>
          <p className="text-muted-foreground text-sm">
            {copy.unavailableDescription}
          </p>
          {onRetry && (
            <Button type="button" variant="outline" onClick={onRetry}>
              {copy.retry}
            </Button>
          )}
        </section>
      ) : (
        status && (
          <WorldsLabsAccessRequestView
            status={status}
            locale={locale}
            onSubmit={onSubmit}
            onRefresh={onRefresh}
            labsHref={withWorldsLocale(labsHref, locale)}
          />
        )
      )}
    </WorldsFlagGate>
  );
}

function LabsAccessRoute() {
  const router = useRouter();
  const loaded = Route.useLoaderData();
  return (
    <LabsAccessPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      status={loaded?.status === 'ready' ? loaded.access : null}
      unavailable={loaded?.status === 'unavailable'}
      onSubmit={async (note) => {
        await worldsData().requestLabsAccess(note);
        await router.invalidate();
      }}
      onRefresh={() => router.invalidate()}
      onRetry={() => void router.invalidate()}
    />
  );
}
