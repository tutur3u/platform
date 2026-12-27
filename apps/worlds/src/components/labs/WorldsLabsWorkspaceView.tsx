import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { useId, useRef, useState } from 'react';
import { LabsBudgetBanner } from './LabsBudgetBanner.tsx';
import {
  type LabsImportableBoard,
  LabsMindImportDialog,
} from './LabsMindImportDialog.tsx';
import {
  type LabsEconomySummary,
  type LabsNpcAgent,
  LabsNpcRosterPanel,
} from './LabsNpcRosterPanel.tsx';
import {
  filterSessions,
  type LabsCopy,
  type ResearchSession,
  resolveLabsCopy,
  type SimulationBudget,
  type SurfaceLocale,
} from './surface-copy.ts';

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring';

export type LabsServer = { id: string; name: string };

export type WorldsLabsWorkspaceViewProps = {
  locale?: SurfaceLocale;
  copy?: Partial<LabsCopy>;
  servers: readonly LabsServer[];
  selectedServerId: string | null;
  onSelectServer: (serverId: string) => void;
  budget: SimulationBudget | null;
  agents: readonly LabsNpcAgent[];
  economy?: LabsEconomySummary | null;
  sessions: readonly ResearchSession[];
  importableBoards: readonly LabsImportableBoard[];
  /** A Mind handoff opens the import dialog with this board selected. */
  initialImportBoardId?: string | null;
  onImportBoard: (boardId: string) => Promise<void>;
  /** False disables Mind import and says so beside the button. */
  importAvailable?: boolean;
};

export function WorldsLabsWorkspaceView({
  locale = 'en',
  copy: overrides,
  servers,
  selectedServerId,
  onSelectServer,
  budget,
  agents,
  economy,
  sessions,
  importableBoards,
  initialImportBoardId,
  onImportBoard,
  importAvailable = true,
}: WorldsLabsWorkspaceViewProps) {
  const copy = resolveLabsCopy(locale, overrides);
  const id = useId();
  const [query, setQuery] = useState('');
  const [importing, setImporting] = useState(
    importAvailable && Boolean(initialImportBoardId && selectedServerId)
  );
  const visibleSessions = filterSessions(sessions, query);
  const importButton = useRef<HTMLButtonElement>(null);
  const timelineMessage =
    sessions.length === 0
      ? copy.timelineEmpty
      : visibleSessions.length === 0
        ? copy.timelineNoMatches
        : null;
  const dateFormat = new Intl.DateTimeFormat(
    locale === 'vi' ? 'vi-VN' : 'en-US',
    { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }
  );

  return (
    <section aria-labelledby={`${id}-title`} className="w-full space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1
          id={`${id}-title`}
          className="font-semibold text-2xl tracking-tight"
        >
          {copy.title}
        </h1>
        <div className="flex flex-wrap items-end gap-3">
          {servers.length === 0 ? (
            <p className="text-muted-foreground text-sm">{copy.noServers}</p>
          ) : (
            <div className="grid w-full gap-2 sm:w-56">
              <Label htmlFor={`${id}-server`}>{copy.serverLabel}</Label>
              <select
                id={`${id}-server`}
                className={selectClass}
                value={selectedServerId ?? ''}
                onChange={(event) => onSelectServer(event.target.value)}
              >
                {selectedServerId === null && <option value="" disabled />}
                {servers.map((server) => (
                  <option key={server.id} value={server.id}>
                    {server.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Button
            ref={importButton}
            type="button"
            disabled={!importAvailable || !selectedServerId}
            aria-describedby={importAvailable ? undefined : `${id}-import-off`}
            onClick={() => setImporting(true)}
          >
            {copy.importBoard}
          </Button>
        </div>
        {!importAvailable && (
          <p
            id={`${id}-import-off`}
            className="w-full text-muted-foreground text-sm"
          >
            {copy.importUnavailable}
          </p>
        )}
      </header>
      {budget && (
        <LabsBudgetBanner copy={copy} locale={locale} budget={budget} />
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section
          aria-labelledby={`${id}-timeline`}
          className="min-w-0 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id={`${id}-timeline`}
              className="font-semibold text-base tracking-tight"
            >
              {copy.timelineTitle}
            </h2>
            <div className="w-full sm:w-64">
              <Label htmlFor={`${id}-filter`} className="sr-only">
                {copy.timelineSearchLabel}
              </Label>
              <Input
                id={`${id}-filter`}
                type="search"
                value={query}
                placeholder={copy.timelineSearchPlaceholder}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          </div>
          <p
            role="status"
            className={
              timelineMessage ? 'text-muted-foreground text-sm' : 'sr-only'
            }
          >
            {timelineMessage}
          </p>
          {visibleSessions.length > 0 && (
            <ol className="space-y-2 border-border border-l pl-4">
              {visibleSessions.map((session) => (
                <li key={session.id} className="space-y-0.5 break-words">
                  <p className="font-medium text-sm">{session.name}</p>
                  <time
                    dateTime={session.startedAt}
                    className="block text-muted-foreground text-xs"
                  >
                    {formatDate(dateFormat, session.startedAt)}
                  </time>
                  {session.note && (
                    <p className="text-muted-foreground text-sm">
                      {session.note}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
        <LabsNpcRosterPanel
          copy={copy}
          locale={locale}
          agents={agents}
          economy={economy}
        />
      </div>
      <LabsMindImportDialog
        copy={copy}
        open={Boolean(importing && selectedServerId)}
        onOpenChange={setImporting}
        boards={importableBoards}
        initialBoardId={initialImportBoardId}
        onImport={onImportBoard}
        returnFocusRef={importButton}
      />
    </section>
  );
}

function formatDate(format: Intl.DateTimeFormat, iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : format.format(date);
}
