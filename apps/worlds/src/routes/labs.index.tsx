import { createFileRoute, useRouter } from '@tanstack/react-router';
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
import {
  type LabsWorkspaceSnapshot,
  WorldsDataRequestError,
  worldsData,
} from '../lib/worlds-data.ts';

type LabsSearch = { server?: string; mindBoard?: string; mindWs?: string };

const optionalText = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined;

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
  loader: async ({ context, deps }) => {
    if (!context.consolidationEnabled) return null;
    try {
      return await worldsData().getLabsWorkspace(deps.server, deps.mindWs);
    } catch (error) {
      if (error instanceof WorldsDataRequestError && error.status === 403)
        return 'forbidden' as const;
      throw error;
    }
  },
  component: LabsRoute,
});

export type LabsPageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  workspace: LabsWorkspaceSnapshot | 'forbidden' | null;
  selectedServerId: string | null;
  initialImportBoardId?: string | null;
  onSelectServer: (serverId: string) => void;
  onImportBoard: (boardId: string) => Promise<void>;
};

export function LabsPage({
  locale,
  consolidationEnabled,
  workspace,
  ...props
}: LabsPageProps) {
  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {workspace === 'forbidden' ? (
        <LabsAccessDenied locale={locale} />
      ) : (
        workspace && (
          <WorldsLabsWorkspaceView
            locale={locale}
            {...workspace}
            {...props}
            importAvailable={false}
          />
        )
      )}
    </WorldsFlagGate>
  );
}

function LabsAccessDenied({ locale }: { locale: WorldsLocale }) {
  const copy = resolveLabsCopy(locale);
  return (
    <section className="w-full space-y-3">
      <h1 className="font-semibold text-2xl tracking-tight">{copy.title}</h1>
      <p className="text-muted-foreground text-sm">{copy.accessDenied}</p>
      <a
        className="font-medium text-sm underline underline-offset-4"
        href={withWorldsLocale(labsAccessHref, locale)}
      >
        {copy.accessRequestLink}
      </a>
    </section>
  );
}

function LabsRoute() {
  const { server, mindBoard, mindWs } = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const selectedServerId = server ?? null;
  return (
    <LabsPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      workspace={Route.useLoaderData()}
      selectedServerId={selectedServerId}
      initialImportBoardId={mindBoard}
      onSelectServer={(next) =>
        void navigate({ search: (prev) => ({ ...prev, server: next }) })
      }
      onImportBoard={async (boardId) => {
        await worldsData().importMindBoard(selectedServerId, boardId, mindWs);
        await router.invalidate();
      }}
    />
  );
}
