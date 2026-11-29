'use client';

import { ArrowLeft, GraduationCap, X } from '@tuturuuu/icons';
import { upskiiPresentationKey } from '@tuturuuu/realtime/meet/room-upskii-presentation';
import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import { useMeetTool } from '../context';
import { ActivityPanel, type ActivityState } from '../activity-panel';
import type { MeetToolPanelProps } from '../live-activities/meet-tool';
import { ToolAction } from '../tool-ui';
import { UpskiiLiveHostControls } from './live-assessment/host-controls';
import { UpskiiLiveAssessmentPanel } from './live-assessment/panel';
import { UpskiiNativePanel } from './upskii-native-panel';
import { upskiiPanelView, upskiiRequestErrorKey } from './upskii-panel-view';
import { UpskiiPicker } from './upskii-picker';
import { UpskiiPresentingView } from './upskii-presenting-view';
import { upskiiRoom } from './upskii-store';

export function UpskiiToolPanel({
  meetingId = 'meeting',
  participantId,
  onClose,
}: MeetToolPanelProps) {
  const t = useTranslations('meet.call.upskii');
  const { enabled, requiresAccount } = useMeetTool();
  const room = upskiiRoom(meetingId);
  const snapshot = useSyncExternalStore(room.subscribe, room.read, room.read);
  const [choosing, setChoosing] = useState(false);
  const view = upskiiPanelView(snapshot, choosing);
  const { request } = snapshot;
  const busy = request.kind === 'pending';

  const nativeEnabled =
    enabled && process.env.NEXT_PUBLIC_MEET_UPSKII_NATIVE_ENABLED === 'true';
  const liveEnabled =
    nativeEnabled &&
    process.env.NEXT_PUBLIC_MEET_UPSKII_LIVE_ENABLED === 'true';
  const canManageLive =
    liveEnabled && !requiresAccount && snapshot.canManageLive === true;
  const live = snapshot.live;

  const state: ActivityState =
    view.kind === 'connecting'
      ? { kind: 'loading' }
      : view.kind === 'waiting'
        ? { kind: 'empty', title: t('waiting_title') }
        : { kind: 'ready' };

  return (
    <ActivityPanel
      title={t('title')}
      icon={GraduationCap}
      status={view.kind === 'presenting' ? t('presenting') : undefined}
      closeLabel={t('close_panel')}
      onClose={() => onClose?.()}
      state={state}
      busy={busy}
    >
      {request.kind === 'failed' && (
        <p role="alert" className="text-destructive text-sm">
          {t(upskiiRequestErrorKey(request.error))}
        </p>
      )}
      {view.kind === 'presenting' && (
        <UpskiiPresentingView
          presentation={view.presentation}
          nativePanel={
            live
              ? liveEnabled &&
                (!requiresAccount || live.run.allowGuests) && (
                  <UpskiiLiveAssessmentPanel
                    key={upskiiPresentationKey(view.presentation)}
                    meetingId={meetingId}
                    participantId={participantId}
                    presentation={view.presentation}
                    clock={live}
                    guest={requiresAccount}
                    canManage={canManageLive}
                    progress={snapshot.progress}
                    changed={snapshot.nativeChanged}
                    refresh={room.refresh}
                  />
                )
              : nativeEnabled &&
                !requiresAccount && (
                  <>
                    {canManageLive &&
                      view.presentation.item.kind === 'assessment' && (
                        <UpskiiLiveHostControls
                          key={upskiiPresentationKey(view.presentation)}
                          meetingId={meetingId}
                          presentationKey={upskiiPresentationKey(
                            view.presentation
                          )}
                          refresh={room.refresh}
                        />
                      )}
                    <UpskiiNativePanel
                      meetingId={meetingId}
                      participantId={participantId}
                      presentation={view.presentation}
                      changed={snapshot.nativeChanged}
                      navigate={view.canPresent ? room.navigate : undefined}
                    />
                  </>
                )
          }
          actions={
            view.canPresent &&
            (!live || snapshot.canManageLive) && (
              <>
                <ToolAction
                  icon={ArrowLeft}
                  label={t('change')}
                  onClick={() => {
                    room.dismissError();
                    setChoosing(true);
                  }}
                />
                <ToolAction
                  icon={X}
                  label={t('stop')}
                  busy={busy && request.action === 'stop'}
                  disabled={busy}
                  onClick={() => room.stop()}
                />
              </>
            )
          }
        />
      )}
      {view.kind === 'picking' && (
        <>
          {view.current && (
            <ToolAction
              icon={ArrowLeft}
              label={t('back_to_presentation')}
              variant="ghost"
              className="self-start"
              onClick={() => setChoosing(false)}
            />
          )}
          <UpskiiPicker
            busy={busy}
            onPresent={(item) => {
              room.present(item);
              setChoosing(false);
            }}
          />
        </>
      )}
    </ActivityPanel>
  );
}
