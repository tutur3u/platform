import React from 'react';
import { View } from 'react-native';
import { GuestEntryEditorScreen } from '../features/guest/GuestEntryEditorScreen';
import { GuestHomeScreen } from '../features/guest/GuestHomeScreen';
import { GuestLibraryScreen } from '../features/guest/GuestLibraryScreen';
import { GuestProductListScreen } from '../features/guest/GuestProductListScreen';
import { MeetCallRoomScreen } from '../features/meet/MeetCallRoomScreen';
import { MeetCollaborationScreen } from '../features/meet/MeetCollaborationScreen';
import { MeetDetailScreen } from '../features/meet/MeetDetailScreen';
import { MeetListScreen } from '../features/meet/MeetListScreen';
import { MeetPlanScreen } from '../features/meet/MeetPlanScreen';
import type { MeetSettingsRecord } from '../features/meet/types';
import type { Locale } from '../l10n';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const pickNoDate = async (): Promise<string | null> => null;
const FIXED_NOW_MS = Date.UTC(2026, 11, 26, 9, 15, 0);

const sampleMeetSettings: MeetSettingsRecord = {
  lockRoom: false,
  saveChat: true,
  shareNotes: true,
  shareRecordings: false,
  allowParticipantRecording: false,
};

const sampleEstimatedCosts = {
  sfuEgressLabel: '$0.18',
  durableRequestsLabel: '1,240',
  miraCostLabel: '$0.05',
  liveCostLabel: '$0.23',
};

export function buildScreensA3(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'GuestHomeScreen',
      element: (
        <GuestHomeScreen
          state="ready"
          locale={locale}
          onSelectProduct={noop}
          onSelectLibrary={noop}
          onSignIn={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'GuestLibraryScreen',
      element: (
        <GuestLibraryScreen
          scopeKey="guest:local"
          kind="education"
          locale={locale}
          items={[
            {
              id: 'gl-1',
              kind: 'education',
              title: 'Quadratic functions',
              group: 'Algebra',
              body: 'Review vertex form and factoring examples.',
              done: true,
              updatedAtLabel: 'Dec 24, 2026',
            },
            {
              id: 'gl-2',
              kind: 'education',
              title: 'Wave interference',
              group: 'Physics',
              body: 'Compare constructive and destructive paths.',
              done: false,
              updatedAtLabel: 'Dec 25, 2026',
            },
            {
              id: 'gl-3',
              kind: 'education',
              title: 'Typography scale',
              group: 'Design',
              body: 'Check body and heading contrast ratios.',
              done: false,
              updatedAtLabel: 'Dec 26, 2026',
            },
          ]}
          onSaveItem={noop}
          onToggleDone={noop}
          onDeleteItem={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'GuestProductListScreen',
      element: (
        <GuestProductListScreen
          scopeKey="guest:local"
          product="tasks"
          locale={locale}
          entries={[
            {
              id: 'gt-1',
              product: 'tasks',
              title: 'Prepare sprint demo notes',
              details: 'Collect screenshots of calendar views.',
              done: false,
              dateIso: '2026-12-26T09:00:00Z',
              dateLabel: 'Dec 26, 2026',
            },
            {
              id: 'gt-2',
              product: 'tasks',
              title: 'Review release checklist',
              details: 'Verify offline mode behavior.',
              done: true,
              dateIso: '2026-12-25T16:00:00Z',
              dateLabel: 'Dec 25, 2026',
            },
          ]}
          onCreateEntry={noop}
          onOpenEntry={noop}
          onToggleEntry={noop}
          onDeleteEntry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'GuestProductListScreen (finance)',
      element: (
        <GuestProductListScreen
          scopeKey="guest:local"
          product="finance"
          locale={locale}
          financeBalances={[
            { currency: 'USD', minorTotal: 24500n },
            { currency: 'VND', minorTotal: 1_250_000n },
          ]}
          entries={[
            {
              id: 'gf-1',
              product: 'finance',
              title: 'Team lunch',
              details: 'Noodle shop near office',
              amountMinor: -1450n,
              currency: 'USD',
              dateIso: '2026-12-26T12:00:00Z',
              dateLabel: 'Dec 26, 2026',
            },
            {
              id: 'gf-2',
              product: 'finance',
              title: 'Workshop stipend',
              details: 'Monthly allowance',
              amountMinor: 25950n,
              currency: 'USD',
              dateIso: '2026-12-20T08:00:00Z',
              dateLabel: 'Dec 20, 2026',
            },
          ]}
          onCreateEntry={noop}
          onOpenEntry={noop}
          onDeleteEntry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'GuestEntryEditorScreen',
      element: (
        <GuestEntryEditorScreen
          scopeKey="guest:local"
          product="finance"
          entry={{
            id: 'gf-1',
            product: 'finance',
            title: 'Team lunch',
            details: 'Noodle shop near office',
            amountMinor: -1450n,
            currency: 'USD',
            dateIso: '2026-12-26T12:00:00Z',
            dateLabel: 'Dec 26, 2026, 12:00 PM',
          }}
          nowIso="2026-12-26T09:00:00Z"
          locale={locale}
          onSave={noop}
          onPickDateTime={pickNoDate}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MeetListScreen',
      element: (
        <MeetListScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          meetings={[
            {
              id: 'm-1',
              name: 'Weekly Product Sync',
              timeIso: '2026-12-26T10:00:00Z',
              timeLabel: 'Dec 26, 2026, 10:00 AM',
              recordingCount: 2,
            },
            {
              id: 'm-2',
              name: 'Mobile Design Review',
              timeIso: '2026-12-27T14:00:00Z',
              timeLabel: 'Dec 27, 2026, 2:00 PM',
            },
            {
              id: 'm-3',
              name: 'Q1 Planning Kickoff',
              timeIso: '2026-12-29T09:00:00Z',
              timeLabel: 'Dec 29, 2026, 9:00 AM',
              syncPending: true,
            },
          ]}
          canManage
          onOpenMeeting={noop}
          onStartInstantMeeting={noop}
          onScheduleMeeting={noop}
          onEditMeeting={noop}
          onDeleteMeeting={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MeetDetailScreen',
      element: (
        <MeetDetailScreen
          scopeKey="u-1:ws-1"
          meetOrigin="https://example.com"
          status="ready"
          locale={locale}
          detail={{
            id: 'm-1',
            roomCode: 'sprint-review-2026',
            name: 'Weekly Product Sync',
            phase: 'lobby',
            role: 'host',
            timeRemainingLabel: '45m left',
            participants: [
              { id: 'u-1', name: 'An Le', role: 'host', muted: false },
              {
                id: 'u-2',
                name: 'Minh Tran',
                role: 'participant',
                muted: true,
              },
              {
                id: 'u-3',
                name: 'Linh Nguyen',
                role: 'participant',
                muted: false,
              },
            ],
            waitingParticipants: [{ id: 'u-4', name: 'Quang Pham' }],
            settings: sampleMeetSettings,
            estimatedCosts: sampleEstimatedCosts,
          }}
          canManage
          onJoinCall={noop}
          onShareInvite={noop}
          onAdmitWaiting={noop}
          onDeclineWaiting={noop}
          onSaveSettings={noop}
          onRefreshCosts={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MeetDetailScreen (ended)',
      element: (
        <MeetDetailScreen
          scopeKey="u-1:ws-1"
          meetOrigin="https://example.com"
          status="ready"
          locale={locale}
          detail={{
            id: 'm-0',
            roomCode: 'retro-dec-2026',
            name: 'December Retrospective',
            phase: 'ended',
            role: 'host',
            canReadNotes: true,
            participants: [
              { id: 'u-1', name: 'An Le', role: 'host', muted: false },
              {
                id: 'u-2',
                name: 'Minh Tran',
                role: 'participant',
                muted: false,
              },
            ],
            reviewSessions: [
              {
                id: 'rs-1',
                title: 'Session 1',
                summary:
                  'Reviewed mobile preview progress and confirmed Q1 rollout dates.',
                decisions: ['Ship preview build before end of December'],
                actionItems: ['Verify offline conflict handling on Android'],
                openQuestions: ['Should grid view remain default on tablets?'],
              },
            ],
            settings: sampleMeetSettings,
            estimatedCosts: sampleEstimatedCosts,
          }}
          canManage
          onRefreshReview={noop}
          onRefreshCosts={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MeetPlanScreen',
      element: (
        <MeetPlanScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          meeting={null}
          defaultStartTimeIso="2026-12-26T10:00:00Z"
          nowIso="2026-12-26T09:00:00Z"
          canManage
          onSave={noop}
          onPickStartTime={pickNoDate}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MeetCollaborationScreen',
      element: (
        <MeetCollaborationScreen
          scopeKey="u-1:ws-1"
          admission="admitted"
          status="ready"
          locale={locale}
          editorBaseUrl="https://example.com"
          meetingId="m-1"
          nonce="preview-nonce-2026"
          canManage
          renderCollaborationView={() => <View />}
          onBack={noop}
        />
      ),
    },
    {
      name: 'MeetCallRoomScreen',
      element: (
        <MeetCallRoomScreen
          scopeKey="u-1:ws-1:m-1"
          admission="admitted"
          status="ready"
          connectionState="open"
          meetOrigin="https://example.com"
          roomCode="sprint-review-2026"
          meetingTitle="Weekly Product Sync"
          selfUserId="u-1"
          selfDisplayName="An Le"
          locale={locale}
          participants={[
            {
              id: 'u-1',
              name: 'An Le',
              role: 'host',
              micEnabled: true,
              cameraEnabled: false,
              isLocal: true,
            },
            {
              id: 'u-2',
              name: 'Minh Tran',
              role: 'participant',
              micEnabled: true,
              cameraEnabled: false,
            },
            {
              id: 'u-3',
              name: 'Linh Nguyen',
              role: 'participant',
              micEnabled: false,
              cameraEnabled: false,
              handRaised: true,
            },
          ]}
          waitingParticipants={[{ id: 'u-4', name: 'Quang Pham' }]}
          approvedParticipants={[{ id: 'u-2', name: 'Minh Tran' }]}
          messages={[
            {
              id: 'mc-1',
              userId: 'u-2',
              displayName: 'Minh Tran',
              body: 'Agenda is ready.',
              createdAtIso: '2026-12-26T09:05:00Z',
            },
          ]}
          unreadChatCount={1}
          roomMiraActive
          roomMiraAcceptorName="An Le"
          roomExpiresAtIso="2026-12-26T09:45:00Z"
          maxRoomDurationSeconds={3600}
          workspaceTier="PRO"
          workspaceName="Acme Studio"
          startedAtIso="2026-12-26T09:00:00Z"
          nowMs={FIXED_NOW_MS}
          isApplePlatform
          micEnabled
          cameraEnabled={false}
          screenShareEnabled={false}
          permissions={{
            canAdmitWaiting: true,
            canDeclineWaiting: true,
            canMuteParticipant: true,
            canRemoveParticipant: true,
            canForgetApproval: true,
            canEndForAll: true,
            canManageSettings: true,
            canViewCosts: true,
            canShareScreen: true,
          }}
          onSetMicrophone={noop}
          onSetCamera={noop}
          onSwitchCamera={noop}
          onSetScreenShare={noop}
          onToggleMiraAudio={noop}
          onSetHandRaised={noop}
          onSendReaction={noop}
          onOpenCollaboration={noop}
          onOpenSettings={noop}
          onOpenCosts={noop}
          onShareInvite={noop}
          onAdmitWaiting={noop}
          onDeclineWaiting={noop}
          onMuteParticipant={noop}
          onRemoveParticipant={noop}
          onForgetApproval={noop}
          onSendMessage={noop}
          onRetryMira={noop}
          onDecideMiraReview={noop}
          onAskPersonalMira={noop}
          onOpenLink={noop}
          onClearUnreadChat={noop}
          onLeaveCall={noop}
          onEndForEveryone={noop}
          onBack={noop}
        />
      ),
    },
  ];
}
