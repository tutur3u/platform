'use client';
import { useMutation } from '@tanstack/react-query';
import {
  hostedPlaygroundPreviewUrl,
  joinHostedPlayground,
  type ProgrammingCollaborationJoin,
} from '@tuturuuu/internal-api/playgrounds';
import {
  type CollaborationPresence,
  replaceProgrammingText,
} from '@tuturuuu/realtime';
import { useTranslations } from 'next-intl';
import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as Y from 'yjs';
import { classNames as cn } from './class-names';
import type { EditorSelectionHandle } from './format/selection';
import {
  MiraAskMenu,
  MiraCodeReview,
  MiraEditorBar,
  miraFocus,
} from './mira-code-presence';
import { isFormatShortcut } from './format-shortcut';
import { isRunShortcut } from './run-shortcut';
import { useOutputDisclosure } from './use-output-disclosure';
import { useProgrammingRoom } from './use-programming-room';
import { runnerGate } from './use-runner-availability';
import { useWorkbenchDiagnostics } from './use-workbench-diagnostics';
import { useWorkbenchFormat } from './use-workbench-format';
import { useWorkbenchRun, type WorkbenchExecution } from './use-workbench-run';
import { WorkbenchEditorStage } from './workbench-editor-stage';
import { WorkbenchEditorStatus } from './workbench-editor-status';
import { WorkbenchFiles, WorkbenchFileTree } from './workbench-files';
import {
  outputView,
  saveState,
  type WorkbenchAction,
} from './workbench-layout';
import {
  type OutputTab,
  WorkbenchMeetingOutput,
  type WorkbenchTestRun,
} from './workbench-meeting-output';
import type { WorkbenchMeeting } from './workbench-meeting';
import { WorkbenchOutput } from './workbench-output';
import { workbenchPermissions } from './workbench-permissions';
import { workbenchRunFailure } from './workbench-run-failure';
import { WorkbenchShareDialog } from './workbench-share-dialog';
import { WorkbenchToolbar } from './workbench-toolbar';

export type { WorkbenchAction } from './workbench-layout';

export function ProgrammingWorkbench({
  projectId,
  roomKey = projectId,
  join,
  checkpoint,
  execution,
  sharedRunId,
  previewUrl,
  problem,
  onTest,
  meeting,
  actions = [],
  suspended = false,
  permissionsKey,
}: {
  projectId: string;
  roomKey?: string;
  join?: () => Promise<ProgrammingCollaborationJoin>;
  checkpoint?: () => Promise<unknown>;
  /** The room's current Run, so every participant follows the same result. */
  sharedRunId?: string;
  previewUrl?: (port: number) => string;
  execution?: WorkbenchExecution;
  problem?: { title: string; prompt: string };
  onTest?: (source: string) => Promise<string>;
  meeting?: WorkbenchMeeting;
  /** Host-owned entries for the overflow menu, e.g. changing or closing the meeting resource. */
  actions?: WorkbenchAction[];
  /** Pause portaled controls while the workbench is hidden. */
  suspended?: boolean;
  /** Changes when a host changes this person's permissions; rejoins at once. */
  permissionsKey?: string;
}) {
  const t = useTranslations('programmingPlayground');
  const room = useProgrammingRoom(
    roomKey,
    join ?? (() => joinHostedPlayground(projectId)),
    permissionsKey
  );
  const [selected, setSelected] = useState('');
  const [stdin, setStdin] = useState('');
  const [port, setPort] = useState('3000');
  const [preview, setPreview] = useState(false);
  const outputDisclosure = useOutputDisclosure(!!meeting?.collapsibleOutput);
  const [promptOpen, setPromptOpen] = useState(true);
  const [shareOpen, setShareOpen] = useState(false);
  const [testOutput, setTestOutput] = useState('');
  const [outputTab, setOutputTab] = useState<OutputTab>(
    problem ? 'tests' : 'console'
  );
  const [cursor, setCursor] = useState<{
    path: string;
    selection: NonNullable<CollaborationPresence['selection']>;
  }>();
  const [jump, setJump] = useState<{
    path: string;
    line: number;
    request: number;
  }>();
  const [failure, setFailure] = useState<{ run: string; index: number }>();
  const project = room.ticket.data?.project;
  const { owner, canExecute, editable } = workbenchPermissions(
    room.ticket.data?.role,
    room.status,
    !!execution,
    meeting?.canRun
  );
  const runnable = canExecute && room.status === 'open';
  const active =
    room.snapshot.files.find((file) => file.path === selected) ??
    room.snapshot.files[0];
  const activePath = active?.path;
  const editorHandle = useRef<EditorSelectionHandle | null>(null);
  const formatting = useWorkbenchFormat({
    doc: room.client?.doc,
    path: activePath,
    editable,
    editor: editorHandle,
  });
  const collaborationClient = room.client;
  const collaborationOpen = room.status === 'open';
  useEffect(() => {
    if (collaborationClient && collaborationOpen && activePath) {
      collaborationClient.presence({
        file: activePath,
        selection: null,
        cursor: null,
        pointer: null,
      });
    }
  }, [activePath, collaborationClient, collaborationOpen]);
  // Following keeps the host's file open and their cursor line in view.
  const followed = meeting?.followOwner
    ? room.presence.find(
        (person) =>
          person.role === 'owner' && person.userId !== room.ticket.data?.actorId
      )
    : undefined;
  const followedFile = followed?.file ?? undefined;
  const followedLine = followed?.cursor?.line;
  useEffect(() => {
    if (!followedFile) return;
    setSelected(followedFile);
    if (followedLine)
      setJump((last) => ({
        path: followedFile,
        line: followedLine,
        request: (last?.request ?? 0) + 1,
      }));
  }, [followedFile, followedLine]);
  // Only this browser's own edits start a compiler check.
  const localEdits = useMemo(
    () => (onEdit: () => void) =>
      collaborationClient?.onLocalEdit(onEdit) ?? (() => undefined),
    [collaborationClient]
  );
  const diagnostics = useWorkbenchDiagnostics({
    roomKey,
    language: project?.language,
    files: room.snapshot.files,
    check: meeting?.check,
    enabled: !!meeting,
    localEdits,
  });
  const {
    result,
    busy,
    phase,
    slowStart,
    waiting,
    sandboxFailed,
    save,
    run,
    runOperation: sendRunOperation,
    runner,
    durationMs,
  } = useWorkbenchRun({
    projectId,
    roomKey,
    execution,
    sharedRunId,
    checkpoint,
    problem: !!problem,
    owner,
    stdin,
    meeting,
    onStarted: () => {
      setOutputTab('console');
      outputDisclosure.reveal();
    },
  });
  const runOperation = (operation: 'run' | 'stop') => {
    if (operation === 'run' && meeting?.collapsibleOutput) {
      setOutputTab('console');
      outputDisclosure.reveal();
    }
    return sendRunOperation(operation);
  };
  const test = useMutation({
    mutationFn: async (): Promise<WorkbenchTestRun | undefined> => {
      setOutputTab('tests');
      outputDisclosure.reveal();
      if (!active) return;
      if (meeting?.runTests) return meeting.runTests(active.content);
      if (onTest) setTestOutput(await onTest(active.content));
    },
  });
  if (room.ticket.isError)
    return (
      <p role="alert" className="p-6 text-muted-foreground text-sm">
        {t('accessError')}
      </p>
    );
  if (!project || !room.client)
    return (
      <p role="status" className="p-6 text-muted-foreground text-sm">
        {t('connecting')}
      </p>
    );
  const files = room.snapshot.files.map((file) => file.path);
  const collaborators = room.presence.filter(
    (person) => person.userId !== room.ticket.data?.actorId
  );
  const mira = meeting?.mira;
  const sharedPresence = mira?.presence;
  const { miraFile, filePresence } = miraFocus(sharedPresence, active?.path);
  const tests = test.data;
  const failedCases = tests?.cases.filter((item) => !item.passed);
  const failedIndex =
    failure && failure.run === tests?.submissionId
      ? failure.index
      : failedCases?.[0]?.index;
  const linked = sharedPresence?.proposedFix;
  const failureLink =
    linked && linked.status !== 'dismissed' && tests
      ? failedCases?.find(
          (item) =>
            linked.linkedFailure === `${tests.submissionId}:${item.index}`
        )
      : undefined;
  const canCheckpoint = owner && editable && (!problem || !!meeting);
  const selectedSave = save.isError
    ? 'failed'
    : saveState(room.saveError, room.savedRevision);
  const { failure: runFailure, retry } = workbenchRunFailure({
    save,
    run,
    result,
    test,
    sandboxFailed,
    retrySave: () => save.mutate(),
    retryTest: () => test.mutate(),
    retryResult: () => void result.refetch(),
    retryRun: () => run.variables && run.mutate(run.variables),
    runAgain: () => runOperation('run'),
  });
  const gate = runnerGate(
    runner.refusal?.id,
    !problem && canExecute,
    runFailure,
    selectedSave
  );
  const runnerDown = gate.id;
  const outputOpen = !!runnerDown || outputDisclosure.open;
  const output = {
    view: {
      ...outputView(!!problem, testOutput, result.data),
      phase,
      // Undefined outside a meeting (Learn); false or true once a meeting console
      // owns the live region.
      slowStart: meeting ? slowStart : undefined,
    },
    save: selectedSave,
    failure: gate.failure,
    onRetry: retry,
    retrying:
      save.isPending || run.isPending || test.isPending || result.isFetching,
    durationMs,
    run: problem
      ? undefined
      : {
          command: room.snapshot.command,
          onCommand: (value: string) =>
            replaceProgrammingText(room.client!.doc.getText('command'), value),
          stdin,
          onStdin: setStdin,
          editable,
        },
  };
  const previewSettings =
    canExecute && !problem
      ? {
          port,
          onPort: setPort,
          url: (value: number) =>
            previewUrl?.(value) ?? hostedPlaygroundPreviewUrl(projectId, value),
          onClose: () =>
            meeting ? setOutputTab('console') : setPreview(false),
        }
      : undefined;
  const showPreview = meeting ? outputOpen && outputTab === 'preview' : preview;
  const menu: WorkbenchAction[] = [
    ...(problem
      ? [
          {
            id: 'prompt',
            label: t(promptOpen ? 'hideProblem' : 'showProblem'),
            onSelect: () => setPromptOpen((value) => !value),
          },
        ]
      : []),
    ...(!problem && canExecute
      ? [
          {
            id: 'preview',
            label: t(showPreview ? 'previewClose' : 'preview'),
            onSelect: () => {
              if (meeting) setOutputTab(showPreview ? 'console' : 'preview');
              else setPreview((value) => !value);
              outputDisclosure.reveal();
            },
          },
        ]
      : []),
    ...(owner && !execution && !problem
      ? [{ id: 'share', label: t('share'), onSelect: () => setShareOpen(true) }]
      : []),
    ...actions,
  ];
  const runFromShortcut = () => {
    if (problem ? !editable || meeting?.canRun === false : !runnable) return;
    if (problem) {
      if ((onTest || meeting?.runTests) && !test.isPending) test.mutate();
    } else if (
      canExecute &&
      !busy &&
      !runnerDown &&
      !run.isPending &&
      !save.isPending
    )
      runOperation('run');
  };
  const analyze = (source: 'chat' | 'live', intent: 'explain' | 'fix') => {
    if (!active || !mira) return;
    const selection =
      cursor?.path === active.path ? cursor.selection : undefined;
    const startLine = selection?.startLine ?? 1;
    const endLine =
      selection && selection.endLine > startLine && selection.endColumn === 1
        ? selection.endLine - 1
        : (selection?.endLine ?? startLine);
    mira.onAction({
      action: 'analyze',
      source,
      intent,
      range: { filePath: active.path, startLine, endLine },
      failure:
        intent === 'fix' && tests && failedIndex !== undefined
          ? { submissionId: tests.submissionId, index: failedIndex }
          : undefined,
    });
  };
  const onShortcut = (event: KeyboardEvent<HTMLElement>) => {
    // Monaco handles the shortcuts itself and marks the event as handled.
    if (event.defaultPrevented) return;
    if (isFormatShortcut(event.nativeEvent)) {
      event.preventDefault();
      formatting.format();
      return;
    }
    if (!isRunShortcut(event.nativeEvent)) return;
    event.preventDefault();
    runFromShortcut();
  };
  // Picking a file by hand stops following the host.
  const pickFile = (path: string) => {
    if (meeting?.followOwner) meeting.onFollowExit?.();
    setSelected(path);
  };
  const onViewOnlyKey = (event: KeyboardEvent<HTMLElement>) => {
    if (editable && meeting?.followOwner) meeting.onFollowExit?.();
    if (editable || !meeting?.onViewOnlyInput) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (
      event.key.length === 1 ||
      event.key === 'Backspace' ||
      event.key === 'Delete' ||
      event.key === 'Enter'
    )
      meeting.onViewOnlyInput();
  };
  return (
    <section
      onKeyDown={onShortcut}
      onKeyDownCapture={onViewOnlyKey}
      className={cn(
        '@container flex h-full min-h-0 min-w-0 flex-col overflow-hidden border bg-background',
        meeting ? 'rounded-[var(--radius-2xl)]' : 'rounded-xl'
      )}
    >
      <WorkbenchToolbar
        suspended={suspended}
        problem={!!problem}
        title={problem?.title ?? project.name}
        language={project.language}
        status={room.status}
        participants={room.presence.map((person) => person.displayName)}
        meeting={
          meeting
            ? {
                mark: mira?.mark,
                onRuntime: meeting.onRuntime,
                runtimePending: meeting.runtimePending,
              }
            : undefined
        }
        controls={
          problem
            ? (onTest || meeting?.runTests) && meeting?.canRun !== false
              ? {
                  kind: 'problem',
                  editable,
                  pending: test.isPending,
                  onTest: () => test.mutate(),
                }
              : { kind: 'none' }
            : canExecute
              ? {
                  kind: 'playground',
                  editable: runnable,
                  busy,
                  pending: run.isPending || save.isPending,
                  cancellable: waiting,
                  onRun: () => runOperation('run'),
                  onStop: () => runOperation('stop'),
                  onSave: canCheckpoint ? () => save.mutate() : undefined,
                  unavailable: runnerDown ? runner.refusal : undefined,
                }
              : { kind: 'none' }
        }
        actions={menu}
        format={
          active
            ? {
                support: formatting.support,
                editable,
                pending: formatting.pending,
                onFormat: formatting.format,
              }
            : undefined
        }
      />
      {problem && promptOpen && (
        <div className="max-h-40 shrink-0 overflow-auto whitespace-pre-wrap border-b bg-muted/20 px-3 py-2 text-sm">
          {problem.prompt}
        </div>
      )}
      <div
        className={cn(
          'flex min-h-0 flex-1',
          meeting && 'flex-col gap-2 p-2 @4xl:flex-row'
        )}
      >
        {meeting && (
          <WorkbenchFileTree
            files={files}
            active={active?.path}
            onSelect={pickFile}
            collaborators={collaborators}
            miraFile={miraFile}
            miraMark={mira?.mark}
          />
        )}
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-1 flex-col',
            meeting &&
              'overflow-hidden rounded-[var(--radius-xl)] border bg-card'
          )}
        >
          <WorkbenchFiles
            files={files}
            active={active?.path}
            onSelect={pickFile}
            collaborators={meeting ? collaborators : undefined}
            miraFile={miraFile}
            miraMark={mira?.mark}
            trailing={
              mira && (active || filePresence) ? (
                <MiraAskMenu
                  suspended={suspended}
                  mira={mira}
                  editable={editable}
                  onAnalyze={analyze}
                />
              ) : undefined
            }
            onAdd={
              !problem && editable
                ? (path) => {
                    room
                      .client!.doc.getMap<Y.Text>('files')
                      .set(path, new Y.Text());
                    setSelected(path);
                  }
                : undefined
            }
          />
          {mira && (active || filePresence) && (
            <MiraEditorBar mira={mira} presence={filePresence} />
          )}
          <WorkbenchEditorStage
            roomKey={roomKey}
            file={active}
            language={project.language}
            editable={editable}
            client={room.client}
            presence={room.presence}
            actorId={room.ticket.data?.actorId}
            mira={filePresence}
            jump={jump?.path === active?.path ? jump : undefined}
            onRunShortcut={runFromShortcut}
            onFormatShortcut={formatting.format}
            onEditor={(handle) => {
              editorHandle.current = handle;
            }}
            scriptDiagnostics={!!meeting}
            fontSize={meeting?.fontSize}
            shareCursor={meeting?.shareCursor ?? true}
            onSelection={
              meeting && active
                ? (selection) => setCursor({ path: active.path, selection })
                : undefined
            }
          />
          {meeting && (
            <WorkbenchEditorStatus
              editable={editable}
              diagnostics={diagnostics}
            />
          )}
          {mira && (
            <MiraCodeReview
              mira={mira}
              presence={filePresence}
              editable={editable}
            />
          )}
        </div>
        {meeting && (
          <WorkbenchMeetingOutput
            {...output}
            tab={outputTab}
            onTab={setOutputTab}
            disclosure={
              meeting.collapsibleOutput
                ? {
                    open: outputOpen,
                    toggle: runnerDown ? undefined : outputDisclosure.toggle,
                  }
                : undefined
            }
            test={tests}
            testing={test.isPending}
            canTest={!!meeting.runTests}
            selectedFailureIndex={failedIndex}
            onSelectFailure={
              tests
                ? (index) => setFailure({ run: tests.submissionId, index })
                : undefined
            }
            failureLink={
              linked && failureLink && files.includes(linked.filePath)
                ? {
                    index: failureLink.index,
                    line: linked.startLine,
                    jump: () => {
                      setSelected(linked.filePath);
                      setJump((last) => ({
                        path: linked.filePath,
                        line: linked.startLine,
                        request: (last?.request ?? 0) + 1,
                      }));
                    },
                  }
                : undefined
            }
            checkpoint={
              canCheckpoint
                ? {
                    pending: save.isPending || run.isPending || busy,
                    save: () => save.mutate(),
                    state:
                      save.isSuccess && selectedSave !== 'failed'
                        ? 'saved'
                        : selectedSave,
                  }
                : undefined
            }
            preview={previewSettings}
            runner={
              runnerDown && runner.refusal
                ? {
                    ...runner.refusal,
                    file: active,
                    onRetry: editable
                      ? runFailure?.step === 'run'
                        ? retry
                        : () => runOperation('run')
                      : undefined,
                    retryDisabled:
                      !editable || busy || run.isPending || save.isPending,
                    saveFailed: gate.saveFailed,
                  }
                : undefined
            }
          />
        )}
      </div>
      {!meeting && (
        <WorkbenchOutput
          {...output}
          open={outputDisclosure.open}
          onToggle={outputDisclosure.toggle}
          preview={preview ? previewSettings : undefined}
        />
      )}
      {owner && !execution && !problem && (
        <WorkbenchShareDialog
          projectId={projectId}
          open={shareOpen && !suspended}
          onOpenChange={setShareOpen}
        />
      )}
    </section>
  );
}
