'use client';
import { CircleAlert, Square } from '@tuturuuu/icons';
import {
  PLAYGROUND_LANGUAGES,
  type PlaygroundLanguage,
} from '@tuturuuu/types/primitives/playgrounds';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import { type ComponentProps, type ReactNode, useState } from 'react';
import { WorkbenchFiles } from './workbench-files';
import { WorkbenchLanguagePicker } from './workbench-language-picker';
import { WorkbenchOverflowMenu } from './workbench-overflow-menu';
import { PresenceStack } from './workbench-presence';
import { WorkbenchRunButton } from './workbench-run-button';
import type { WorkbenchControls } from './workbench-toolbar';

/** The room's problem, cut to fit the row; pressing it shows all of it. */
function ToolbarNotice({
  notice,
  suspended = false,
}: {
  notice?: string;
  suspended?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (open && (suspended || !notice)) setOpen(false);
  if (!notice) return null;
  return (
    <Popover open={open && !suspended} onOpenChange={setOpen}>
      <span role="alert" className="sr-only">
        {notice}
      </span>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="min-w-0 max-w-48 shrink"
        >
          <CircleAlert
            aria-hidden="true"
            className="size-3.5 shrink-0 text-destructive"
          />
          <span className="truncate text-destructive @max-md:sr-only">
            {notice}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-72 max-w-[calc(100vw-1rem)]"
        onCloseAutoFocus={(event) => {
          // A suspended workbench is hidden, so it must not take focus.
          if (suspended) event.preventDefault();
        }}
      >
        <p className="text-sm">{notice}</p>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The meeting workbench's only toolbar: the runtime, the open files, Run and
 * one menu for the rest. Stop joins Run while there is something to stop.
 */
export function WorkbenchMeetingToolbar({
  language,
  onRuntime,
  runtimePending,
  problem,
  suspended,
  files,
  people = [],
  notice,
  lead,
  controls,
  menu,
}: {
  language: PlaygroundLanguage;
  onRuntime?: (value: PlaygroundLanguage) => void;
  runtimePending?: boolean;
  problem: boolean;
  suspended?: boolean;
  files: ComponentProps<typeof WorkbenchFiles>;
  /** Who is here, on surfaces whose own frame does not already show it. */
  people?: readonly string[];
  /** A lasting problem with the room, cut to fit beside Run and opened in full. */
  notice?: string;
  /** A control that belongs before Run, such as asking to edit. */
  lead?: ReactNode;
  controls: WorkbenchControls;
  menu: ComponentProps<typeof WorkbenchOverflowMenu>;
}) {
  const t = useTranslations('programmingPlayground');
  const languages = PLAYGROUND_LANGUAGES.filter(
    (value) => !problem || value !== 'shell'
  );
  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b px-1.5">
      <WorkbenchLanguagePicker
        language={language}
        languages={languages}
        onChange={onRuntime}
        pending={runtimePending}
        suspended={suspended}
      />
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
      <WorkbenchFiles {...files} inline />
      <ToolbarNotice notice={notice} suspended={suspended} />
      <PresenceStack names={people} className="mx-1" />
      {lead}
      {controls.kind === 'problem' && (
        <WorkbenchRunButton
          compact
          label={t('test')}
          busy={controls.pending}
          disabled={!controls.editable || controls.pending}
          onRun={controls.onTest}
        />
      )}
      {controls.kind === 'playground' && (
        <>
          {(controls.busy || controls.cancellable) && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8 shrink-0"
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
          )}
          <WorkbenchRunButton
            label={t('run')}
            busy={controls.busy || controls.pending}
            disabled={controls.pending || !controls.editable || controls.busy}
            unavailable={controls.unavailable}
            onRun={controls.onRun}
          />
        </>
      )}
      <WorkbenchOverflowMenu {...menu} suspended={suspended} />
    </header>
  );
}
