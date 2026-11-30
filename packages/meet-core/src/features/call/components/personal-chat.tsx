'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LockKeyhole } from '@tuturuuu/icons';
import {
  askPersonalMeetAssistant,
  confirmMeetMiraAccount,
  InternalApiError,
  readPrivateMiraPolicy,
  setPrivateMiraChoice,
} from '@tuturuuu/internal-api';
import { readMeetAiRefusal } from '@tuturuuu/internal-api/meet-ai-refusal';
import { Button } from '@tuturuuu/ui/button';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { MEETING_APP } from '../../../runtime';
import { liveErrorMessageKey } from '../../live-assistant/live-errors';
import { useLiveSession } from '../../live-assistant/live-session-store';
import { MiraWorkspaceOff } from '../../live-assistant/mira-workspace-off';
import { confirmPrivateChoice } from '../../live-assistant/private-choice';
import { miraAccountConfirmationKey } from '../../live-assistant/use-mira-account-confirmation';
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
  PersonalChatPrivacyRow,
  PersonalChatToolbar,
} from './personal-chat-toolbar';
import { roomMiraConsentKey } from './room-mira-key';
import { usePrivateMiraShare } from './use-private-mira-share';
import { useRoomMiraConsent } from './use-room-mira';

export type { MiraTutorReference };

const privateFailureKeys = {
  ai_consent_required: 'personal_data_consent_required',
  owner_must_enable: 'personal_workspace_unavailable',
  terms_required: 'personal_workspace_unavailable',
  out_of_credits: 'personal_credits_unavailable',
  operator_disabled: 'personal_workspace_disabled_unavailable',
  temporary_error_retry: 'personal_service_unavailable',
  consent_required: 'personal_consent_required',
  account_confirmation_required: 'personal_account_confirmation_required',
  ai_data_consent_required: 'personal_data_consent_required',
  account_ineligible: 'personal_account_unavailable',
  meeting_unavailable: 'personal_join_required',
  rate_limited: 'personal_rate_limited',
  daily_credit_limit: 'personal_daily_credit_limit',
  content_filtered: 'personal_content_filtered',
  output_limit: 'personal_output_limit',
  model_unavailable: 'personal_model_unavailable',
  model_not_on_plan: 'personal_model_not_on_plan',
  MIRA_ACCOUNT_CONFIRMATION_REQUIRED: 'personal_account_confirmation_required',
  MIRA_ACCOUNT_UNAVAILABLE: 'personal_account_unavailable',
  MIRA_CONSENT_REQUIRED: 'personal_consent_required',
  MIRA_CREDITS_UNAVAILABLE: 'personal_credits_unavailable',
  MIRA_DEPLOYMENT_DISABLED: 'personal_deployment_unavailable',
  MIRA_DEPLOYMENT_UNAVAILABLE: 'personal_deployment_unavailable',
  MIRA_PRIVATE_CONSENT_UNAVAILABLE: 'personal_room_unavailable',
  MIRA_PRIVATE_CONTENT_FILTERED: 'personal_content_filtered',
  MIRA_PRIVATE_FAILED: 'personal_answer_failed',
  MIRA_PRIVATE_JOIN_REQUIRED: 'personal_join_required',
  MIRA_PRIVATE_MODEL_UNAVAILABLE: 'personal_model_unavailable',
  MIRA_PRIVATE_OFF: 'personal_off_in_meeting',
  MIRA_PRIVATE_OUTPUT_LIMIT: 'personal_output_limit',
  MIRA_PRIVATE_PROVIDER_FAILED: 'personal_provider_failed',
  MIRA_PRIVATE_RATE_LIMITED: 'personal_rate_limited',
  MIRA_PRIVATE_REQUEST_FAILED: 'personal_request_failed',
  MIRA_PRIVATE_ROOM_UNAVAILABLE: 'personal_room_unavailable',
  MIRA_PROVIDER_UNAVAILABLE: 'personal_provider_unavailable',
  MIRA_SERVICE_UNAVAILABLE: 'personal_service_unavailable',
  MIRA_WORKSPACE_DISABLED_UNAVAILABLE:
    'personal_workspace_disabled_unavailable',
  MIRA_WORKSPACE_UNAVAILABLE: 'personal_workspace_unavailable',
} as const;

function personalFailureKey(error: unknown) {
  const legacyCode =
    error && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined;
  if (
    legacyCode === 'MIRA_PRIVATE_PROVIDER_FAILED' ||
    legacyCode === 'MIRA_PROVIDER_UNAVAILABLE'
  )
    return privateFailureKeys[legacyCode];
  const code =
    (error && typeof error === 'object' && 'meetAiRefusal' in error
      ? readMeetAiRefusal(error.meetAiRefusal)?.code
      : undefined) ?? legacyCode;
  return typeof code === 'string' && Object.hasOwn(privateFailureKeys, code)
    ? privateFailureKeys[code as keyof typeof privateFailureKeys]
    : error &&
        typeof error === 'object' &&
        'status' in error &&
        error.status === 429
      ? 'personal_rate_limited'
      : 'personal_answer_failed';
}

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
  const t = useTranslations('meet.call');
  const liveT = useTranslations('meet.live');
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
  const [history, setHistory] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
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
  const retry = useRef<{
    question: string;
    requestId: string;
    startedAt: number;
  } | null>(null);
  const ask = useMutation({
    onError: (error) => {
      // Only a confirmed terminal receipt can safely use a new request ID.
      const code = 'code' in error ? error.code : undefined;
      const refusal =
        'meetAiRefusal' in error ? error.meetAiRefusal : undefined;
      if (
        (!!refusal &&
          typeof refusal === 'object' &&
          'retryWithNewRequestId' in refusal &&
          refusal.retryWithNewRequestId === true) ||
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
      const result = await askPersonalMeetAssistant(meetingId, {
        ...retry.current,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        history: history.slice(-12).map(({ body, assistant }) => ({
          body: body.slice(0, 2000),
          assistant,
        })),
      });
      setHistory((current) => {
        const turns: Turn[] = [
          ...current,
          { id: crypto.randomUUID(), body: question, assistant: false },
          {
            id: crypto.randomUUID(),
            body: result.text,
            assistant: true,
            question,
          },
        ];
        return turns.slice(-40);
      });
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
      if (!policy.available)
        throw new InternalApiError(
          'Private Mira is unavailable',
          403,
          policy.refusal?.code ??
            `MIRA_${(policy.unavailableReason ?? 'account').toUpperCase()}_UNAVAILABLE`
        );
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
  const canTalk = !!session && !!session.accountId;
  const talk = () => {
    if (!session) return;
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
      return;
    }
    if (ask.isPending || prepare.isPending) return;
    if (v2) prepare.mutate({ action: 'send', confirm: false });
    else ask.mutate(text);
  };
  const failure = prepare.isError
    ? personalFailureKey(prepare.error)
    : ask.isError
      ? personalFailureKey(ask.error)
      : null;
  return (
    <>
      {v2 && (
        <PersonalChatPrivacyRow
          summary={liveT('private_notice_summary')}
          permissions={{
            ...capabilityRules,
            fixedRules: !permissions?.onToggle,
            privateShare,
          }}
        />
      )}
      {!v2 && (
        <PersonalChatToolbar
          voice={canTalk}
          voiceLocked={live}
          permissions={capabilityRules}
          onInfoOpenChange={setCapabilityInfoOpen}
        />
      )}
      <PersonalChatMessages
        history={history}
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
        retrying={ask.isError && ask.variables === draft.trim()}
      >
        {failure === 'personal_workspace_unavailable' ? (
          <div
            role="alert"
            className="rounded-xl border bg-muted/35 p-3 text-sm"
          >
            <MiraWorkspaceOff wsId={wsId} />
          </div>
        ) : (
          failure && (
            <p role="alert" className="text-destructive text-sm">
              {t(failure)}
            </p>
          )
        )}
        {session?.error && (
          <p role="alert" className="text-destructive text-sm">
            {liveT(liveErrorMessageKey(session.error))}
          </p>
        )}
        {!v2 && accountId && failure === 'personal_consent_required' && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              enable.reset();
              setConfirmEnable(true);
            }}
          >
            <LockKeyhole className="size-4" />
            {t('personal_enable')}
          </Button>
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
