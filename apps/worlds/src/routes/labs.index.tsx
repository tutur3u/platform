import { createFileRoute, useRouter } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import {
  labsAccessHref,
  resolveLabsCopy,
} from '../components/labs/surface-copy.ts';
import { WorldsLabsWorkspaceView } from '../components/labs/WorldsLabsWorkspaceView.tsx';
import { withWorldsLocale } from '../components/shell/paths.ts';
import { WorldsFlagGate } from '../components/shell/WorldsFlagGate.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';
import { type LabsWorkspaceSnapshot, worldsData } from '../lib/worlds-data.ts';
import { WorldsDataRequestError } from '../lib/worlds-data-errors.ts';

type LabsSearch = { server?: string; mindBoard?: string; mindWs?: string };

export type LabsLoadIssue = 'forbidden' | 'unavailable';

export type LabsLoadResult =
  | { status: 'ready'; workspace: LabsWorkspaceSnapshot }
  | { status: LabsLoadIssue };

const optionalText = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined;

/** Turns missing Labs access or unavailable Hive routes into clear page states. */
export async function loadLabsWorkspace(
  serverId: string | null,
  mindWs: string | null
): Promise<LabsLoadResult> {
  try {
    return {
      status: 'ready',
      workspace: await worldsData().getLabsWorkspace(serverId, mindWs),
    };
  } catch (error) {
    if (error instanceof WorldsDataRequestError && error.status === 403) {
      return { status: 'forbidden' };
    }
    return { status: 'unavailable' };
  }
}

export const Route = createFileRoute('/labs/')({
  validateSearch: (search: Record<string, unknown>): LabsSearch => ({
    server: optionalText(search.server),
    mindBoard: optionalText(search.mindBoard),
    mindWs: optionalText(search.mindWs),
  }),
  loaderDeps: ({ search }) => ({
    server: search.server ?? null,
    mindWs: search.mindWs ?? null,
  }),
  ssr: false,
  loader: ({ context, deps }) =>
    context.consolidationEnabled
      ? loadLabsWorkspace(deps.server, deps.mindWs)
      : null,
  component: LabsRoute,
});

export type LabsPageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  workspace: LabsWorkspaceSnapshot | null;
  loadIssue?: LabsLoadIssue | null;
  selectedServerId: string | null;
  initialImportBoardId?: string | null;
  onSelectServer: (serverId: string) => void;
  onImportBoard: (boardId: string) => Promise<void>;
  onRetry?: () => void;
};

export function LabsPage({
  locale,
  consolidationEnabled,
  workspace,
  loadIssue = null,
  onRetry,
  ...props
}: LabsPageProps) {
  const copy = resolveLabsCopy(locale);
  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {loadIssue === 'forbidden' ? (
        <section className="mx-auto max-w-lg space-y-4 rounded-xl border border-border bg-card p-6">
          <h1 className="font-semibold text-xl tracking-tight">
            {copy.accessRequiredTitle}
          </h1>
          <p className="text-muted-foreground text-sm">
            {copy.accessRequiredDescription}
          </p>
          <a
            href={withWorldsLocale(labsAccessHref, locale)}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 font-medium text-primary-foreground text-sm hover:bg-primary/90"
          >
            {copy.accessTitle}
          </a>
        </section>
      ) : loadIssue === 'unavailable' ? (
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
        workspace && (
          <WorldsLabsWorkspaceView locale={locale} {...workspace} {...props} />
        )
      )}
    </WorldsFlagGate>
  );
}

function LabsRoute() {
  const { server, mindBoard, mindWs } = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const loaded = Route.useLoaderData();
  const selectedServerId = server ?? null;
  return (
    <LabsPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      workspace={loaded?.status === 'ready' ? loaded.workspace : null}
      loadIssue={loaded && loaded.status !== 'ready' ? loaded.status : null}
      selectedServerId={selectedServerId}
      initialImportBoardId={mindBoard}
      onSelectServer={(next) =>
        void navigate({ search: (prev) => ({ ...prev, server: next }) })
      }
      onImportBoard={async (boardId) => {
        if (!selectedServerId) return;
        await worldsData().importMindBoard(selectedServerId, boardId, mindWs);
        await router.invalidate();
      }}
      onRetry={() => void router.invalidate()}
    />
  );
}
