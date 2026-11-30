import { useQueryClient } from '@tanstack/react-query';
import type { MeetAiChunk, MeetAiSession } from '@tuturuuu/internal-api';
import { Dialog } from '@tuturuuu/ui/dialog';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { type ReactNode, useState } from 'react';
import { roomMiraConsentKey } from '../../src/features/call/components/room-mira-key';
import { MiraEnableDialogContent } from '../../src/features/live-assistant/mira-enable-dialog-content';
import { registerMiraEnableHost } from '../../src/features/live-assistant/mira-enable-request';
import { MeetingAiPanel } from '../../src/features/meeting-ai/meeting-ai-panel';
import { NotesSharingControl } from '../../src/features/meeting-ai/notes-sharing-control';

// The rebuilt Transcript & notes panel over fixed state: a long live session
// with speaker groups and collapsed silence, the idle state while Mira is
// off for the room, the blocked workspace state, and the one-step Mira
// dialog. `?scene=transcript-panel&view=<live|idle|blocked|dialog|dialog-room>`.
const noop = () => {};
const session = (over: Partial<MeetAiSession> = {}): MeetAiSession => ({
  id: 's1',
  user_id: 'u-you',
  created_at: '2026-11-29T09:00:00Z',
  ended_at: null,
  notes_started_at: null,
  notes_status: 'pending',
  notes: null,
  notes_cost_usd: null,
  ...over,
});
const SILENT = '[Không có lời nói nghe được]';
const script: [string | null, string][] = [
  ['Lan Pham', 'Chào mọi người, mình bắt đầu với checklist ra mắt nhé.'],
  ['Lan Pham', 'Đầu tiên là phần chép lời trong cuộc gọi.'],
  ['Minh Tran', 'QA đã duyệt thanh điều khiển cuộc gọi hôm qua.'],
  [null, SILENT],
  [null, SILENT],
  [null, SILENT],
  [null, SILENT],
  ['Minh Tran', 'Xin lỗi, mình vừa mất kết nối một chút.'],
  ['Lan Pham', 'Không sao. Tiếp theo là ghi chú AI và việc cần làm.'],
  [null, '[Music]'],
  [null, '[Music]'],
  ['An Vo', 'Mình sẽ cập nhật tài liệu hướng dẫn trước thứ Sáu.'],
  ['An Vo', 'Và gửi bản xem trước cho cả nhóm.'],
  [null, '[crosstalk]'],
  ['Lan Pham', 'Tốt, vậy chốt lịch ra mắt vào tuần sau.'],
  [null, SILENT],
  [null, SILENT],
  ['Minh Tran', 'Mình đồng ý.'],
];
const chunks = script.map(
  ([name, transcript], sequence): MeetAiChunk =>
    ({
      id: `c${sequence}`,
      sequence,
      start_seconds: sequence * 10,
      duration_seconds: 10,
      status: 'completed',
      transcript,
      cost_usd: null,
      segments: [
        {
          speaker: name ? { label: name } : null,
          kind: 'microphone',
          startSeconds: sequence * 10 + 1,
          transcript,
        },
      ],
    }) as MeetAiChunk
);

function ai(over: Record<string, unknown>, data: object = {}) {
  return {
    wsId: 'ws',
    meetingId: 'room',
    data: {
      available: true,
      configured: true,
      canManage: true,
      sessions: [],
      chunks: [],
      model: 'm',
      transcriptionCostUsd: null,
      notesCostUsd: null,
      estimatedCostUsd: null,
      unpricedRequests: null,
      inputTokens: null,
      outputTokens: null,
      ...data,
    },
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: noop,
    busy: false,
    phase: null,
    capturing: false,
    captureError: false,
    creditFailure: null,
    recovering: false,
    pendingChunks: 0,
    start: async () => {},
    finish: async () => {},
    ...over,
  } as never;
}

const roomOff = {
  available: true,
  version: 'v',
  acceptance: null,
  choice: null,
  lastChoice: null,
  pausing: false,
  ready: false,
  canAccept: true,
  status: { active: false, included: 0, admitted: 3 },
  boxTickedByDefault: true,
  accountConfirmation: 'confirmed',
  noticeMode: 'room',
};
const audienceOff = {
  kind: 'owner',
  setting: { attested: false, attestedAt: null, attestedByCurrentUser: false },
};

function Panel({ children }: { children: ReactNode }) {
  // The side panel's default width, inline because Tailwind does not scan
  // fixtures.
  return (
    <div
      className="flex flex-col overflow-hidden rounded-2xl border bg-background"
      style={{ width: '22.5rem', height: '44rem' }}
    >
      {children}
    </div>
  );
}

export function TranscriptPanelScene({ view }: { view: string | null }) {
  const client = useQueryClient();
  // Seeded once so the fixture never asks a server.
  useState(() => {
    const seen = { staleTime: Number.POSITIVE_INFINITY };
    client.setQueryDefaults(roomMiraConsentKey('room'), seen);
    client.setQueryDefaults(['meet-mira-audience'], seen);
    client.setQueryData(roomMiraConsentKey('room'), roomOff);
    client.setQueryData(
      ['meet-mira-audience', 'u-you', 'ws'],
      view === 'dialog-room'
        ? { kind: 'owner', setting: { ...audienceOff.setting, attested: true } }
        : audienceOff
    );
    // Stands in for the call's dialog host so in-panel actions show.
    registerMiraEnableHost();
    return true;
  });
  const sharing = (
    <NotesSharingControl wsId="ws" meetingId="room" variant="row" />
  );
  const value =
    view === 'idle'
      ? ai({})
      : view === 'blocked'
        ? ai({}, { available: false, unavailableReason: 'audience' })
        : ai({ capturing: true }, { sessions: [session()], chunks });
  return (
    <WorkspaceVisibilityProvider actorId="u-you">
      <main className="flex flex-wrap items-start gap-6 bg-muted/30 p-6">
        <Panel>
          <MeetingAiPanel ai={value} inCall onClose={noop} settings={sharing} />
        </Panel>
        {view?.startsWith('dialog') && (
          <Dialog open>
            <MiraEnableDialogContent
              wsId="ws"
              meetingId="room"
              canManage
              workspaceBlocked={view === 'dialog'}
              onEnabled={view === 'dialog-room' ? async () => {} : undefined}
              onDecline={noop}
              onDone={noop}
            />
          </Dialog>
        )}
      </main>
    </WorkspaceVisibilityProvider>
  );
}
