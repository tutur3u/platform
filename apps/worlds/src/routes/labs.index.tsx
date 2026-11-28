import { createFileRoute, useRouter } from '@tanstack/react-router';
import { WorldsLabsWorkspaceView } from '../components/labs/WorldsLabsWorkspaceView.tsx';
import { WorldsFlagGate } from '../components/shell/WorldsFlagGate.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';
import { type LabsWorkspaceSnapshot, worldsData } from '../lib/worlds-data.ts';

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
  loader: ({ context, deps }) =>
    context.consolidationEnabled
      ? worldsData().getLabsWorkspace(deps.server, deps.mindWs)
      : null,
  component: LabsRoute,
});

export type LabsPageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  workspace: LabsWorkspaceSnapshot | null;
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
      {workspace && (
        <WorldsLabsWorkspaceView locale={locale} {...workspace} {...props} />
      )}
    </WorldsFlagGate>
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
