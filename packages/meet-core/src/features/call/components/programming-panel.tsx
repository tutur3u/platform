'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import {
  useActivityActive,
  useActivityModalOpen,
} from '../stage-layout/activity-pane-context';
import {
  checkMeetProgramming,
  checkpointMeetProgramming,
  createMeetPlayground,
  ensureMeetProgramming,
  getMeetPlaygroundRun,
  getMeetProgramming,
  getMeetProgrammingMira,
  getMeetProgrammingTest,
  InternalApiError,
  type MeetProgrammingMiraAction,
  runMeetPlayground,
  selectMeetProgramming,
  testMeetProgramming,
  updateMeetProgrammingMira,
} from '@tuturuuu/internal-api';
import type { RunnerAvailability } from '@tuturuuu/programming-ui';
import type { MeetingProgramming } from '@tuturuuu/realtime/meet';
import { meetBrowserPath } from '@tuturuuu/utils/meet-url';
import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import {
  PROGRAMMING_HOST_ACCESS_REQUIRED,
  PROGRAMMING_LEARNER_ACCESS_REQUIRED,
} from '../lib/programming-access-codes';
import { MiraMark } from './mira-mark';
import { ProgrammingAccessBar } from './programming-access-bar';
import { ProgrammingResetConfirm } from './programming-reset-confirm';
import { ProgrammingRunHistory } from './programming-run-history';
import {
  type CoprogrammingRoom,
  meetProgrammingAccessApi,
  useProgrammingAccess,
} from './use-programming-access';
import { ProgrammingEmptyState } from './programming-empty-state';
import { PROGRAMMING_LANGUAGE_LABELS } from './programming-languages';
import {
  forgetRoomPlayground,
  readRoomPlaygrounds,
  rememberRoomPlayground,
} from './programming-room-playgrounds';
import {
  type ProgrammingKind,
  type ProgrammingLanguage,
  ProgrammingSetup,
} from './programming-setup';
import {
  MiraBlockedNotice,
  miraSettingBlock,
} from '../../meet-ai-refusal/mira-blocked-notice';

const Workbench = dynamic(
  () => import('@tuturuuu/programming-ui').then((m) => m.ProgrammingWorkbench),
  { ssr: false }
);
export const meetingProgrammingApi = {
  read: getMeetProgramming,
  select: selectMeetProgramming,
  create: createMeetPlayground,
  ensure: ensureMeetProgramming,
  run: runMeetPlayground,
  readRun: getMeetPlaygroundRun,
  test: testMeetProgramming,
  readTest: getMeetProgrammingTest,
  checkpoint: checkpointMeetProgramming,
  readMira: getMeetProgrammingMira,
  changeMira: updateMeetProgrammingMira,
  check: checkMeetProgramming,
};
const ACTIVE_TEST = ['queued', 'running', 'cancel_requested'];

/** Names why the room refused programming access, so the viewer can act on it. */
function programmingAccessMessage(error: unknown, isHost: boolean) {
  const code = error instanceof InternalApiError ? error.code : undefined;
  if (code === PROGRAMMING_HOST_ACCESS_REQUIRED)
    return isHost ? 'accessHostOwnRequired' : 'accessHostRequired';
  if (code === PROGRAMMING_LEARNER_ACCESS_REQUIRED)
    return 'accessLearnerRequired';
  return 'accessError';
}

export function ProgrammingPanel({
  meetingId,
  wsId,
  accountId,
  preparing = false,
  canManage,
  selection,
  api = meetingProgrammingApi,
  previewUrl,
  room,
  accessApi,
}: {
  meetingId: string;
  wsId?: string;
  accountId?: string;
  preparing?: boolean;
  canManage: boolean;
  selection: MeetingProgramming | null;
  api?: Omit<
    typeof meetingProgrammingApi,
    'readMira' | 'changeMira' | 'check' | 'ensure'
  > &
    Partial<
      Pick<
        typeof meetingProgrammingApi,
        'readMira' | 'changeMira' | 'check' | 'ensure'
      >
    >;
  previewUrl?: (port: number) => string;
  /** The call's live presence and permissions; absent on native surfaces. */
  room?: CoprogrammingRoom;
  accessApi?: typeof meetProgrammingAccessApi;
}) {
  const t = useTranslations('programmingPlayground');
  const collabT = useTranslations('meet.collaboration');
  const meetUxV2 = useMeetCallUx();
  const locale = useLocale() === 'vi' ? 'vi' : 'en';
  const cache = useQueryClient();
  // A hidden tab or pane keeps its editor and room state but stops polling.
  const onScreen = useActivityActive();
  const [kind, setKind] = useState<ProgrammingKind>('playground');
  const [id, setId] = useState('');
  const [language, setLanguage] = useState<ProgrammingLanguage>('python');
  // Auto-create or reuse the series/meeting playground instead of blocking hosts on a setup modal.
  const [setupOpen, setSetupOpen] = useState(false);
  const autoEnsuredScopeRef = useRef<string | null>(null);
  const ensureScopeKey = `${meetingId}:${accountId ?? 'host'}`;
  const paneVisible = useActivityModalOpen(true);
  const [runnerAvailabilityByLanguage, setRunnerAvailabilityByLanguage] =
    useState<Partial<Record<ProgrammingLanguage, RunnerAvailability>>>({});
  const key = [
    'meet-programming',
    meetingId,
    accountId,
    selection?.id,
    selection?.language,
  ];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const current = await api.read(meetingId);
      if (
        !current.selection &&
        canManage &&
        api.ensure &&
        autoEnsuredScopeRef.current !== ensureScopeKey
      ) {
        autoEnsuredScopeRef.current = ensureScopeKey;
        try {
          const ensured = await api.ensure(meetingId, {
            name: t('meetingPlaygroundName', {
              language: PROGRAMMING_LANGUAGE_LABELS.python,
            }),
            language: 'python',
          });
          rememberRoomPlayground(
            meetingId,
            ensured.selection.language,
            ensured.selection.id
          );
          return await api.read(meetingId);
        } catch {
          return current;
        }
      }
      return current;
    },
    refetchInterval: onScreen ? 45000 : false,
    retry: false,
  });
  const select = useMutation({
    mutationFn: (clear: boolean) =>
      api.select(meetingId, clear ? null : { kind, id, language }),
    onSuccess: () => {
      setSetupOpen(false);
      return cache.invalidateQueries({ queryKey: key });
    },
  });
  // A new playground starts from the language's template, so switching the
  // runtime also switches the starter code.
  const createPlayground = async (next: ProgrammingLanguage) => {
    const project = await api.create(meetingId, {
      name: t('meetingPlaygroundName', {
        language: PROGRAMMING_LANGUAGE_LABELS[next] ?? next,
      }),
      empty: false,
      language: next,
    });
    await api.select(meetingId, {
      kind: 'playground',
      id: project.id,
      language: next,
    });
    rememberRoomPlayground(meetingId, next, project.id);
    return project;
  };
  // Switching back to a language reopens the playground this room already
  // used for it, with its code, instead of adding another project.
  const switchPlayground = async (
    from: MeetingProgramming,
    next: ProgrammingLanguage
  ) => {
    rememberRoomPlayground(meetingId, from.language, from.id);
    const known = readRoomPlaygrounds(meetingId)[next];
    if (known) {
      try {
        return await api.select(meetingId, {
          kind: 'playground',
          id: known,
          language: next,
        });
      } catch (error) {
        // Only a playground the service says is gone or no longer matches is
        // replaced. A passing failure keeps the mapping so a retry reopens it.
        if (
          !(error instanceof Error && 'status' in error) ||
          !(error instanceof InternalApiError)
        )
          throw error;
        const { status } = error;
        if (status !== 400 && status !== 404 && status !== 409) throw error;
        forgetRoomPlayground(meetingId, next);
      }
    }
    return createPlayground(next);
  };
  const create = useMutation({
    mutationFn: (nextLanguage?: ProgrammingLanguage) =>
      createPlayground(nextLanguage ?? language),
    onSuccess: async (project) => {
      setId(project.id);
      setSetupOpen(false);
      void cache.invalidateQueries({ queryKey: key });
    },
  });
  const active = query.data?.selection ? query.data : null;
  const coprogramming = useProgrammingAccess({
    meetingId,
    canManage,
    room,
    joined:
      active && 'capabilities' in active ? active.capabilities : undefined,
    selection,
    api: accessApi,
  });
  const [resetOpen, setResetOpen] = useState(false);
  const { capabilities } = coprogramming;
  const readMira = api.readMira;
  const runCheck = api.check;
  const changeMira = api.changeMira;
  const miraKey = [
    ...key,
    'mira',
    active?.selection.id,
    active?.selection.language,
  ];
  const mira = useQuery({
    queryKey: miraKey,
    queryFn: () => readMira!(meetingId),
    enabled: !!active && !!readMira,
    refetchInterval: (query) =>
      onScreen ? (query.state.data?.voiceDraft ? 3000 : 12000) : false,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const miraAction = useMutation({
    mutationFn: (action: MeetProgrammingMiraAction) =>
      changeMira!(meetingId, active!.selection, action),
    onSettled: () => cache.invalidateQueries({ queryKey: miraKey }),
  });
  const switchRuntime = useMutation({
    mutationFn: (next: {
      from: MeetingProgramming;
      language: ProgrammingLanguage;
    }) =>
      next.from.kind === 'problem'
        ? api.select(meetingId, { ...next.from, language: next.language })
        : switchPlayground(next.from, next.language),
    onSuccess: () => cache.invalidateQueries({ queryKey: key }),
  });
  // A Mira block shows its own fix above the workbench instead.
  const miraBlocked = !!miraSettingBlock(miraAction.error);
  const miraError = miraBlocked ? null : miraAction.error;
  const miraCode =
    miraError && 'code' in miraError ? miraError.code : undefined;
  const miraErrorState =
    miraError && miraError instanceof InternalApiError
      ? miraCode === 'MIRA_CONSENT_REQUIRED'
        ? 'consent'
        : miraCode === 'MIRA_LIVE_REQUIRED'
          ? 'live'
          : 'status' in miraError &&
              miraError.status === 409 &&
              miraAction.variables?.action === 'resolve'
            ? 'conflict'
            : 'unavailable'
      : miraError
        ? 'unavailable'
        : undefined;
  const miraSelection = mira.data?.selection;
  const miraMatches =
    miraSelection?.id === active?.selection.id &&
    miraSelection?.kind === active?.selection.kind &&
    miraSelection?.language === active?.selection.language;
  async function join() {
    const data = await api.read(meetingId);
    if (!data.selection) throw new Error('Programming unavailable');
    return data;
  }
  async function test(source: string) {
    const queued = await api.test(meetingId, source);
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const result = await api.readTest(meetingId, queued.id);
      if (!ACTIVE_TEST.includes(result.status))
        return {
          submissionId: queued.id,
          output:
            result.output ??
            (result.status === 'succeeded' ? '' : t('testRunFailed')),
          cases: result.cases ?? [],
        };
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('Programming test timed out');
  }
  const runtimeSelection =
    canManage && active?.role === 'owner' ? active.selection : null;
  const pending =
    select.isPending || create.isPending || switchRuntime.isPending;
  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-col gap-2 wrap-anywhere"
      data-owns-space
    >
      {canManage && (
        <ProgrammingSetup
          open={setupOpen && paneVisible}
          onOpenChange={setSetupOpen}
          wsId={wsId}
          accountId={accountId}
          kind={kind}
          id={id}
          language={language}
          languageLocked={kind === 'playground' && !!id}
          pending={pending}
          failed={select.isError || create.isError}
          onKind={(value) => {
            setKind(value);
            setId('');
            if (value === 'problem' && language === 'shell')
              setLanguage('python');
          }}
          onId={(value, projectLanguage) => {
            setId(value);
            if (projectLanguage) setLanguage(projectLanguage);
          }}
          onLanguage={setLanguage}
          onOpen={() => select.mutate(false)}
          onCreate={() => create.mutate(language)}
        />
      )}
      {query.isError && (
        <p role="alert" className="px-3 text-destructive text-sm">
          {t(programmingAccessMessage(query.error, canManage))}
        </p>
      )}
      {miraBlocked && (
        <div className="px-3">
          <MiraBlockedNotice
            error={miraAction.error}
            meetingId={meetingId}
            retry={() => miraAction.mutate(miraAction.variables!)}
          />
        </div>
      )}
      {switchRuntime.isError && (
        <p role="alert" className="px-3 text-destructive text-sm">
          {t('switchFailed')}
        </p>
      )}
      {active && (
        <ProgrammingAccessBar
          role={coprogramming.role}
          people={coprogramming.people}
          access={coprogramming.access}
          requested={capabilities.requested}
          following={coprogramming.following}
          fontSize={coprogramming.fontSize}
          pending={coprogramming.pending}
          hint={coprogramming.hint}
          history={
            active.selection.kind === 'playground' ? (
              <ProgrammingRunHistory
                runs={coprogramming.runs}
                read={(runId) => api.readRun(meetingId, runId)}
              />
            ) : undefined
          }
          onFollow={coprogramming.setFollowing}
          onFontSize={coprogramming.setFontSize}
          onRaise={(raise) => coprogramming.raise(raise)}
          onChange={(change) => coprogramming.change(change)}
        />
      )}
      {canManage && active && (
        <ProgrammingResetConfirm
          open={resetOpen && paneVisible}
          onOpenChange={setResetOpen}
          pending={pending}
          onConfirm={() => {
            setResetOpen(false);
            setLanguage(active.selection.language);
            create.mutate(active.selection.language);
          }}
        />
      )}
      {active ? (
        <div className="min-h-0 min-w-0 flex-1">
          <Workbench
            permissionsKey={coprogramming.permissionsKey}
            key={`${accountId ?? 'native'}:${meetingId}:${active.selection.id}:${active.selection.language}`}
            projectId={active.project.id}
            suspended={!paneVisible}
            sharedRunId={
              selection && selection.id === active.project.id
                ? selection.runId
                : undefined
            }
            roomKey={`meeting:${meetingId}:${active.selection.id}:${active.selection.language}`}
            join={join}
            checkpoint={() => api.checkpoint(meetingId)}
            previewUrl={
              previewUrl ??
              ((port) =>
                meetBrowserPath(
                  `/api/meet-call/${encodeURIComponent(meetingId)}/programming/preview/${port}/`
                ))
            }
            execution={{
              run: (payload) => api.run(meetingId, payload),
              read: (runId) => api.readRun(meetingId, runId),
            }}
            problem={
              active.problem
                ? {
                    title: active.problem.title[locale],
                    prompt: active.problem.prompt[locale],
                  }
                : undefined
            }
            meeting={{
              collapsibleOutput: meetUxV2,
              canRun: capabilities.run,
              fontSize: coprogramming.fontSize,
              followOwner: coprogramming.following && !capabilities.admin,
              onFollowExit: () => coprogramming.setFollowing(false),
              shareCursor: capabilities.cursors,
              onViewOnlyInput: coprogramming.showHint,
              mira: {
                presence:
                  miraMatches && !mira.isError
                    ? (mira.data?.miraPresence ?? null)
                    : null,
                voiceDraft:
                  miraMatches && !mira.isError ? mira.data?.voiceDraft : null,
                manage: canManage && !!changeMira && active.role === 'owner',
                pending: miraAction.isPending,
                error: miraErrorState,
                mark: <MiraMark size={16} />,
                onAction: (action) => miraAction.mutate(action),
              },
              runTests: active.problem ? test : undefined,
              onRuntime: runtimeSelection
                ? (next) => {
                    if (next !== runtimeSelection.language && !pending)
                      switchRuntime.mutate({
                        from: runtimeSelection,
                        language: next,
                      });
                  }
                : undefined,
              runtimePending: switchRuntime.isPending,
              runnerAvailability:
                runnerAvailabilityByLanguage[active.selection.language] ??
                'ready',
              onRunnerAvailability: (availability) => {
                setRunnerAvailabilityByLanguage((previous) => ({
                  ...previous,
                  [active.selection.language]: availability,
                }));
              },
              check:
                runCheck && capabilities.edit
                  ? (payload, signal) => runCheck(meetingId, payload, signal)
                  : undefined,
            }}
            actions={
              canManage
                ? [
                    {
                      id: 'new-playground',
                      label: collabT('programming_start_fresh'),
                      disabled: pending,
                      onSelect: () => setResetOpen(true),
                    },
                    {
                      id: 'change-resource',
                      label: t('changeResource'),
                      disabled: switchRuntime.isPending,
                      onSelect: () => setSetupOpen(true),
                    },
                    {
                      id: 'close-room',
                      label: t('close'),
                      destructive: true,
                      disabled: select.isPending || switchRuntime.isPending,
                      onSelect: () => select.mutate(true),
                    },
                  ]
                : []
            }
          />
        </div>
      ) : (
        <ProgrammingEmptyState
          canManage={canManage}
          waiting={preparing || query.isPending}
          onOpen={() => setSetupOpen(true)}
        />
      )}
    </div>
  );
}
