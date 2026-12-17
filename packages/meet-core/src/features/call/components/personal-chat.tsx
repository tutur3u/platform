'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  askPersonalMeetAssistant,
  confirmMeetMiraAccount,
  InternalApiError,
  readPrivateMiraPolicy,
  setPrivateMiraChoice,
} from '@tuturuuu/internal-api';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { MEETING_APP } from '../../../runtime';
import { liveErrorMessageKey } from '../../live-assistant/live-errors';
import { useLiveSession } from '../../live-assistant/live-session-store';
import { confirmPrivateChoice } from '../../live-assistant/private-choice';
import { nextTurnAt } from '../../live-assistant/turn-time';
import { MeetAiRefusalState } from '../../meet-ai-refusal/meet-ai-refusal-state';
import { showModelFallbackNotice } from '../../meeting-ai-settings/model-fallback';
import {
  meetAiRefusalFromError,
  refusalCooldownSeconds,
} from '../../meet-ai-refusal/refusal-from-error';
import { miraAccountConfirmationKey } from '../../live-assistant/use-mira-account-confirmation';
import { useMiraDraftRequest } from '../lib/mira-draft-request';
import { useMeetUxV2 } from '../prejoin/prejoin-context';
import { MiraConfirmDialog } from './mira-confirm-dialog';
import type { MiraPermissionsProps } from './mira-permissions-card';
import { EnableMiraDialog, ShareSnippetDialog } from './personal-chat-dialogs';
import { PersonalChatComposer } from './personal-chat-composer';
import { PersonalChatLiveStatus } from './personal-chat-live-status';
import {
  type MiraTutorReference,
  PersonalChatMessages,
  type Turn,
} from './personal-chat-messages';
import {
  AssistantInfo,
  PersonalChatShareRow,
  PersonalChatToolbar,
} from './personal-chat-toolbar';
import { roomMiraConsentKey } from './room-mira-key';
import { usePrivateMiraShare } from './use-private-mira-share';
import { useRoomMiraConsent } from './use-room-mira';

export type { MiraTutorReference };

export function PersonalChat({
  meetingId,
  accountId,
  wsId,
  onShare,
  referenceForAnswer,
  permissions,
}: {
  meetingId: string;
  accountId?: string;
  wsId?: string;
  onShare: (body: string) => Promise<unknown>;
  referenceForAnswer?: (answer: {
    question: string;
    body: string;
  }) => MiraTutorReference | undefined;
  permissions?: MiraPermissionsProps;
}) {
  const callT = useTranslations('meet.call');
  const liveT = useTranslations('meet.live');
  const settingsT = useTranslations('meet.ai_settings');
  const locale = useLocale();
  const v2 = useMeetUxV2() && MEETING_APP === 'meet';
  const queryClient = useQueryClient();
  const roomConsent = useRoomMiraConsent(meetingId, false).data;
  const session = useLiveSession(meetingId, accountId);
  const [capabilityInfoOpen, setCapabilityInfoOpen] = useState(false);
  const { policy: privatePolicy, privateShare } = usePrivateMiraShare(
    meetingId,
    accountId,
    v2,
    capabilityInfoOpen
  );
  const capabilityRules = {
    ...permissions,
    enabled: permissions?.enabled ?? privatePolicy?.capabilities,
  };
  // The Meet AI switch keeps Mira off everywhere: nothing here can work.
  const switchedOff =
    (privatePolicy?.available === false &&
      privatePolicy.unavailableReason === 'deployment') ||
    (roomConsent?.available === false && roomConsent.off === 'deployment');
  const [history, setHistory] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  useMiraDraftRequest('private', setDraft);
  const [retryDeadline, setRetryDeadline] = useState(0);
  const [elapsedRetryDeadline, setElapsedRetryDeadline] = useState(0);
  const coolingDown = retryDeadline > elapsedRetryDeadline;
  useEffect(() => {
    if (!retryDeadline) return;
    const timeout = window.setTimeout(
      () => setElapsedRetryDeadline(retryDeadline),
      Math.max(0, retryDeadline - Date.now())
    );
    return () => window.clearTimeout(timeout);
  }, [retryDeadline]);
  const enforceRateLimit = (error: unknown) => {
    if (meetAiRefusalFromError(error).code !== 'rate_limited') return;
    const deadline = Date.now() + refusalCooldownSeconds(error) * 1000;
    setRetryDeadline((current) => Math.max(current, deadline));
  };
  const [confirmEnable, setConfirmEnable] = useState(false);
  const [confirmationIntent, setConfirmationIntent] = useState<
    'send' | 'talk' | null
  >(null);
  const awaitingConfirmation =
    confirmationIntent !== null &&
    (!roomConsent?.available ||
      roomConsent.accountConfirmation !== 'confirmed');
  const [share, setShare] = useState<string | null>(null);
  const activeScope = useRef({ accountId, meetingId });
  activeScope.current = { accountId, meetingId };
  // The question shows as soon as it is sent and joins the history with its answer.
  const [asking, setAsking] = useState<Turn | null>(null);
  const askingRef = useRef<Turn | null>(null);
  const showAsking = (turn: Turn | null) => {
    askingRef.current = turn;
    setAsking(turn);
  };
  // New turns never sort before one already shown, whichever clock stamped it.
  const latestAt = useRef(0);
  latestAt.current = Math.max(
    0,
    ...history.map((turn) => turn.at),
    asking?.at ?? 0,
    ...(session?.transcript ?? []).map((turn) => turn.at ?? 0)
  );
  const retry = useRef<{
    question: string;
    requestId: string;
    startedAt: number;
  } | null>(null);
  const ask = useMutation({
    onError: (error) => {
      enforceRateLimit(error);
      // Only a confirmed terminal receipt can safely use a new request ID.
      const code = 'code' in error ? error.code : undefined;
      if (
        meetAiRefusalFromError(error).retryWithNewRequestId ||
        code === 'MIRA_PRIVATE_REQUEST_FAILED' ||
        (!code && 'status' in error && error.status === 422)
      )
        retry.current = null;
    },
    mutationFn: async (question: string) => {
      if (retry.current?.question !== question)
        retry.current = {
          question,
          requestId: crypto.randomUUID(),
          startedAt: Date.now(),
        };
      const asked =
        askingRef.current?.body === question
          ? askingRef.current
          : {
              id: crypto.randomUUID(),
              body: question,
              assistant: false as const,
              at: nextTurnAt(latestAt.current),
            };
      showAsking(asked);
      const result = await askPersonalMeetAssistant(meetingId, {
        ...retry.current,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        history: history
          .filter((turn) => !turn.assistant || !turn.grounding)
          .slice(-12)
          .map(({ body, assistant }) => ({
            body: body.slice(0, 2000),
            assistant,
          })),
      });
      showModelFallbackNotice(result, settingsT('fallback_used'));
      setHistory((current) => {
        const turns: Turn[] = [
          ...current,
          asked,
          {
            id: crypto.randomUUID(),
            body: result.notices?.includes('search_result_expired')
              ? callT('assistant_search_result_expired')
              : result.text,
            assistant: true,
            at: nextTurnAt(Math.max(latestAt.current, asked.at)),
            ...(result.grounding ? { grounding: result.grounding } : {}),
            question,
          },
        ];
        return turns.slice(-40);
      });
      showAsking(null);
      retry.current = null;
      setDraft('');
    },
  });
  const enable = useMutation({
    mutationFn: async () => {
      const policy = await readPrivateMiraPolicy(meetingId);
      if (!accountId || !policy.available || policy.accountId !== accountId)
        throw new Error('Private Mira is unavailable');
      await setPrivateMiraChoice(
        meetingId,
        policy.version,
        'continue',
        accountId
      );
      const confirmed = await readPrivateMiraPolicy(meetingId);
      if (
        confirmed.choice?.meetingId !== meetingId ||
        confirmed.choice.accountId !== accountId
      )
        throw new Error('Private Mira account changed');
      confirmPrivateChoice(confirmed, 'continue');
      return { accountId, meetingId };
    },
    onSuccess: (scope) => {
      setConfirmEnable(false);
      if (
        scope.accountId === activeScope.current.accountId &&
        scope.meetingId === activeScope.current.meetingId &&
        draft.trim()
      )
        ask.mutate(draft.trim());
    },
  });
  const prepare = useMutation({
    onError: enforceRateLimit,
    mutationFn: async ({
      action,
      confirm,
    }: {
      action: 'send' | 'talk';
      confirm: boolean;
    }) => {
      const scope = { accountId, meetingId };
      const policy = await readPrivateMiraPolicy(meetingId);
      if (!accountId || policy.accountId !== accountId)
        throw new Error('Private Mira account changed');
      if (!policy.available) {
        const unavailable = new InternalApiError(
          'Private Mira is unavailable',
          403,
          policy.refusal?.code ??
            `MIRA_${(policy.unavailableReason ?? 'account').toUpperCase()}_UNAVAILABLE`
        );
        unavailable.meetAiRefusal = policy.refusal;
        throw unavailable;
      }
      if (policy.choice && policy.choice.choice !== 'continue')
        throw new InternalApiError(
          'Private Mira is off in this meeting',
          403,
          'MIRA_PRIVATE_OFF'
        );
      if (policy.accountConfirmation === 'required') {
        if (!confirm) return { ...scope, action, needsConfirmation: true };
        const next = await confirmMeetMiraAccount(meetingId, accountId, locale);
        queryClient.setQueryData(roomMiraConsentKey(meetingId), next);
        void queryClient.invalidateQueries({
          queryKey: miraAccountConfirmationKey(accountId),
        });
      } else if (policy.accountConfirmation !== 'confirmed') {
        throw new Error('Mira confirmation is unavailable');
      }
      if (!policy.choice) {
        await setPrivateMiraChoice(
          meetingId,
          policy.version,
          'continue',
          accountId
        );
      }
      void queryClient.invalidateQueries({
        queryKey: ['mira-private-choice', meetingId],
      });
      return { ...scope, action, needsConfirmation: false };
    },
    onSuccess: (result) => {
      if (
        result.accountId !== activeScope.current.accountId ||
        result.meetingId !== activeScope.current.meetingId
      )
        return;
      if (result.needsConfirmation) {
        setConfirmationIntent(result.action);
        return;
      }
      setConfirmationIntent(null);
      if (result.action === 'talk') void session?.controls.start();
      else if (draft.trim()) ask.mutate(draft.trim());
    },
  });
  const publish = useMutation({
    mutationFn: async (text: string) => {
      await onShare(text);
      setShare(null);
    },
  });
  const live =
    !!session && !['idle', 'error', 'ended'].includes(session.status);
  const liveReady =
    live &&
    session.mode === 'personal' &&
    ['listening', 'paused'].includes(session.status);
  // Each send brings the transcript back to the newest message.
  const [sent, setSent] = useState(0);
  const canTalk = !!session && !!session.accountId;
  const talk = () => {
    if (!session || Date.now() < retryDeadline) return;
    if (v2) prepare.mutate({ action: 'talk', confirm: false });
    else if (session.accepted) void session.controls.start();
    else session.controls.openConsent();
  };
  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    if (session && liveReady) {
      session.controls.send({ type: 'text', text });
      setDraft('');
      setSent((count) => count + 1);
      return;
    }
    if (
      ask.isPending ||
      prepare.isPending ||
      blockedDraft ||
      Date.now() < retryDeadline
    )
      return;
    setSent((count) => count + 1);
    if (v2) prepare.mutate({ action: 'send', confirm: false });
    else ask.mutate(text);
  };
  const failedRequest = prepare.isError
    ? prepare.error
    : ask.isError
      ? ask.error
      : null;
  const refusal = failedRequest ? meetAiRefusalFromError(failedRequest) : null;
  const blockedDraft = ask.isError && ask.variables === draft.trim();
  const retryFailed = ({ freshRequestId }: { freshRequestId: boolean }) => {
    if (Date.now() < retryDeadline) return;
    if (prepare.isError) {
      if (prepare.variables) prepare.mutate(prepare.variables);
      return;
    }
    // A fresh id is used only where the server marked the old one finished.
    if (freshRequestId) retry.current = null;
    if (ask.variables) ask.mutate(ask.variables);
  };
  // A session still running keeps its Pause and Stop until it ends.
  if (v2 && switchedOff && !live)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-3 py-8">
        <p role="status" className="text-center text-muted-foreground text-sm">
          {liveT('off_for_meet')}
        </p>
        <PersonalChatShareRow share={privateShare} />
      </div>
    );
  return (
    <>
      {!v2 && (
        <PersonalChatToolbar
          voice={canTalk}
          voiceLocked={live}
          permissions={capabilityRules}
          onInfoOpenChange={setCapabilityInfoOpen}
        />
      )}
      <PersonalChatMessages
        history={asking ? [...history, asking] : history}
        sent={sent}
        session={session}
        pending={ask.isPending}
        referenceForAnswer={referenceForAnswer}
        onShare={(body) => {
          publish.reset();
          setShare(body);
        }}
        onTalk={canTalk && !live ? talk : undefined}
      />
      <PersonalChatComposer
        draft={draft}
        onDraft={setDraft}
        onSubmit={submit}
        onTalk={canTalk && !live ? talk : undefined}
        locked={
          ask.isPending ||
          enable.isPending ||
          confirmEnable ||
          prepare.isPending ||
          awaitingConfirmation
        }
        blockedDraft={blockedDraft || (!liveReady && coolingDown)}
        leading={
          v2 ? (
            <AssistantInfo
              align="start"
              summary={liveT('private_notice_summary')}
              permissions={{
                ...capabilityRules,
                fixedRules: !permissions?.onToggle,
                privateShare,
              }}
            />
          ) : undefined
        }
      >
        {v2 && <PersonalChatShareRow share={privateShare} />}
        {refusal && (
          <MeetAiRefusalState
            key={`${prepare.submittedAt}:${ask.submittedAt}`}
            refusal={refusal}
            meetingId={meetingId}
            wsId={wsId}
            cooldownDeadline={retryDeadline}
            retrying={ask.isPending || prepare.isPending}
            onRetry={retryFailed}
            onConsent={
              !accountId
                ? undefined
                : v2
                  ? () => enable.mutate()
                  : () => {
                      enable.reset();
                      setConfirmEnable(true);
                    }
            }
            onConfirmAccount={
              v2
                ? () => prepare.mutate({ action: 'send', confirm: false })
                : undefined
            }
          />
        )}
        {session?.error && (
          <p role="alert" className="text-destructive text-sm">
            {liveT(liveErrorMessageKey(session.error))}
          </p>
        )}
        {live && session && <PersonalChatLiveStatus session={session} />}
      </PersonalChatComposer>
      {v2 ? (
        <MiraConfirmDialog
          open={awaitingConfirmation}
          pending={prepare.isPending}
          failed={prepare.isError}
          onDismiss={() => {
            prepare.reset();
            setConfirmationIntent(null);
          }}
          onConfirm={() =>
            confirmationIntent &&
            prepare.mutate({ action: confirmationIntent, confirm: true })
          }
        />
      ) : (
        <EnableMiraDialog
          open={confirmEnable}
          onOpenChange={setConfirmEnable}
          pending={enable.isPending}
          failed={enable.isError}
          onContinue={() => enable.mutate()}
        />
      )}
      <ShareSnippetDialog
        text={share}
        onText={setShare}
        onClose={() => setShare(null)}
        pending={publish.isPending}
        failed={publish.isError}
        onConfirm={(text) => publish.mutate(text)}
      />
    </>
  );
}
