'use client';
import { LockKeyhole, Users } from '@tuturuuu/icons';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { useEffect, useRef, useState } from 'react';
import { usePendingMiraDraft } from '../lib/mira-draft-request';
import { ChatPanel } from './chat-panel';
import { PersonalChat } from './personal-chat';
import { useMiraSurface } from './use-mira-surface';

// The list pads its triggers, so each trigger sets its own touch height.
const TOUCH_TAB = 'pointer-coarse:min-h-11';

export function ConversationPanel({
  solo: _solo,
  wsId,
  referenceForAnswer,
  roomFeedback,
  ...props
}: ComponentProps<typeof ChatPanel> & {
  solo: boolean;
  roomFeedback?: boolean;
  wsId?: string;
  referenceForAnswer?: ComponentProps<
    typeof PersonalChat
  >['referenceForAnswer'];
}) {
  const tm = useTranslations('meet.call.miraEverywhere');
  // A room gaining participants never switches or publishes a private draft.
  const [mode, setMode] = useState('room');
  const privateTab = useRef<HTMLButtonElement>(null);
  // The tab follows the header's Mira control: no assistant, no tab.
  const { off } = useMiraSurface(props.meetingId, props.accountId);
  useEffect(() => {
    if (off || roomFeedback || props.mentionRequest) setMode('room');
  }, [off, props.mentionRequest, roomFeedback]);
  const privateDraft = usePendingMiraDraft('private');
  const roomDraft = usePendingMiraDraft('room');
  useEffect(() => {
    if (privateDraft) setMode('personal');
    else if (roomDraft) setMode('room');
  }, [privateDraft, roomDraft]);
  return (
    <Tabs
      value={off ? 'room' : mode}
      onValueChange={setMode}
      className="flex min-h-0 flex-1 flex-col gap-0"
    >
      {!off && (
        <TabsList className="mx-4 my-2 grid grid-cols-2 pointer-coarse:h-auto">
          <TabsTrigger value="room" className={TOUCH_TAB}>
            <Users aria-hidden className="size-4" />
            <span className="truncate">{tm('roomTab')}</span>
          </TabsTrigger>
          <TabsTrigger ref={privateTab} value="personal" className={TOUCH_TAB}>
            <LockKeyhole aria-hidden className="size-4" />
            <span className="truncate">{tm('tutor.tab')}</span>
          </TabsTrigger>
        </TabsList>
      )}
      <TabsContent
        value="room"
        forceMount
        {...(off ? { role: undefined, 'aria-labelledby': undefined } : {})}
        className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
      >
        <ChatPanel
          {...props}
          wsId={wsId}
          onOpenPrivateMira={
            off
              ? undefined
              : () => {
                  setMode('personal');
                  privateTab.current?.focus();
                }
          }
          mentionRequest={off || mode === 'room' ? props.mentionRequest : 0}
        />
      </TabsContent>
      {!off && (
        <TabsContent
          value="personal"
          forceMount
          className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
        >
          <PersonalChat
            meetingId={props.meetingId}
            accountId={props.accountId}
            wsId={wsId}
            onShare={props.onSendChat}
            permissions={props.mira?.permissions}
            referenceForAnswer={referenceForAnswer}
          />
        </TabsContent>
      )}
    </Tabs>
  );
}
