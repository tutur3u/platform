'use client';
import { Ellipsis, Loader2, Save, Square, Users } from '@tuturuuu/icons';
import type { PlaygroundLanguage } from '@tuturuuu/types/primitives/playgrounds';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import { WorkbenchDropdown } from './workbench-dropdown';
import {
  type WorkbenchFormat,
  WorkbenchFormatButton,
} from './workbench-format-button';
import { LANGUAGE_LABELS } from './workbench-language';
import type { WorkbenchAction } from './workbench-layout';
import type { RunnerRefusal } from './workbench-meeting';
import { WorkbenchRunButton } from './workbench-run-button';

export type WorkbenchControls =
  | {
      kind: 'playground';
      editable: boolean;
      busy: boolean;
      onRun: () => void;
      onStop: () => void;
      onSave?: () => void;
      pending: boolean;
      /** The Run is only waiting for a free runner, so Stop cancels the wait. */
      cancellable?: boolean;
      /** Id of the card explaining that runs are unavailable; Run stays visible but disabled. */
      unavailable?: RunnerRefusal;
    }
  | {
      kind: 'problem';
      editable: boolean;
      onTest: () => void;
      pending: boolean;
    }
  | { kind: 'none' };

/** Learn's playground header: identity and runtime on the left, Run and the two secondary actions on the right, the rest in a menu. */
export function WorkbenchToolbar({
  title,
  language,
  status,
  participants,
  controls,
  actions,
  format,
  suspended,
}: {
  suspended?: boolean;
  title: string;
  language: PlaygroundLanguage;
  status: 'connecting' | 'open' | 'offline';
  participants: string[];
  controls: WorkbenchControls;
  actions: WorkbenchAction[];
  /** Format for the open file; absent while no file is open. */
  format?: WorkbenchFormat;
}) {
  const t = useTranslations('programmingPlayground');
  const iconButton = 'size-8 rounded-full';
  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div className="flex min-w-0 flex-col leading-tight">
          <strong className="truncate font-semibold text-sm">{title}</strong>
          <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
            {status !== 'open' ? (
              <output className="flex shrink-0 items-center gap-1">
                <Loader2
                  className="size-3 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                {t(status)}
              </output>
            ) : (
              <span
                className="flex shrink-0 items-center gap-1"
                title={participants.join(', ')}
              >
                <Users className="size-3" aria-hidden="true" />
                {t('hereCount', { count: participants.length })}
                <span className="sr-only">{participants.join(', ')}</span>
              </span>
            )}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
          {LANGUAGE_LABELS[language]}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {format && <WorkbenchFormatButton {...format} />}
        {controls.kind === 'problem' && (
          <WorkbenchRunButton
            label={t('test')}
            busy={controls.pending}
            disabled={!controls.editable || controls.pending}
            onRun={controls.onTest}
          />
        )}
        {controls.kind === 'playground' && (
          <>
            <WorkbenchRunButton
              label={t('run')}
              busy={controls.busy || controls.pending}
              disabled={controls.pending || !controls.editable || controls.busy}
              unavailable={controls.unavailable}
              onRun={controls.onRun}
            />
            <Button
              size="icon"
              variant="outline"
              className={iconButton}
              aria-label={t('stop')}
              title={t('stop')}
              disabled={
                (controls.pending && !controls.cancellable) ||
                !controls.editable ||
                !!controls.unavailable
              }
              onClick={controls.onStop}
            >
              <Square className="size-3.5" />
            </Button>
            {controls.onSave && (
              <Button
                size="icon"
                variant="ghost"
                className={iconButton}
                aria-label={t('save')}
                title={t('save')}
                disabled={
                  controls.pending || !controls.editable || controls.busy
                }
                onClick={controls.onSave}
              >
                <Save className="size-3.5" />
              </Button>
            )}
          </>
        )}
        {actions.length > 0 && (
          <WorkbenchDropdown suspended={suspended}>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className={iconButton}
                aria-label={t('more')}
              >
                <Ellipsis className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              {actions.map((action) => (
                <DropdownMenuItem
                  key={action.id}
                  disabled={action.disabled}
                  variant={action.destructive ? 'destructive' : 'default'}
                  onSelect={action.onSelect}
                >
                  {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </WorkbenchDropdown>
        )}
      </div>
    </header>
  );
}
