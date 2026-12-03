'use client';
import { Crown } from '@tuturuuu/icons';
import type {
  MeetApprovedParticipant,
  MeetRealtimePresence,
  MeetRealtimeWaitingParticipant,
  MeetRoomSettings,
} from '@tuturuuu/realtime/meet';
import { canReceiveMeetRoomAdmin } from '@tuturuuu/realtime/meet';
import { ScrollArea } from '@tuturuuu/ui/scroll-area';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  ROSTER_ROW_TARGETS,
  useRosterFocusKeeper,
} from '../hooks/use-roster-focus-keeper';
import { useRovingRows } from '../hooks/use-roving-rows';
import { MiraAudioStatus } from './mira-audio-status';
import { MiraParticipantsRow } from './mira-voice-bar';
import {
  ParticipantActions,
  type ParticipantNavigation,
} from './participant-actions';
import { AttendeeGroup, RosterNotice } from './attendee-group';
import { ParticipantRow } from './participant-row';
import { useParticipantLocation } from '../hooks/use-participant-location';
import { ParticipantsWaitingGroup } from './participants-waiting-group';
import { type AttendeesFilter, attendeesView } from '../lib/trusted-attendees';
import { AttendeesFilterChips } from './attendees-filter';
import { AttendeesPermissions } from './attendees-permissions';
import { AttendeesToolbar } from './attendees-toolbar';
import { TrustedAwayGroup } from './trusted-away-group';

export { RoomPermissionToggles } from './room-permission-toggles';

/**
 * Radix wraps scroll content in a `display: table` div that grows to its
 * widest child, so rows never shrink and `truncate` never engages. Pin that
 * wrapper to the panel width so content truncates or wraps at any panel size.
 */
export const PEOPLE_PANEL_SCROLL_CLASS =
  'min-h-0 min-w-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block [&_[data-radix-scroll-area-viewport]>div]:!min-w-0 [&_[data-radix-scroll-area-viewport]>div]:w-full [&_[data-radix-scroll-area-viewport]>div]:max-w-full';

type MediaOverride = NonNullable<MeetRoomSettings['mediaOverrides']>[string];

/**
 * The Attendees tab: one searchable list grouped into admins, speakers,
 * viewers and (for people who manage the room) the waiting room. For the
 * host it also holds the room's trusted attendees: a Trusted mark on people
 * in the call, the trusted people who are away in a dimmed group, and
 * All / In call / Trusted filters. Rows take one tab stop; arrow keys move
 * between them and Enter opens the focused person's actions, which list only
 * what the viewer may do.
 */
export function ParticipantsPanel({
  approved,
  miraActive = false,
  onForget,
  canManage,
  onAdmitAll,
  settingsClockSkew = 0,
  onDenyAll,
  onSettingsChange,
  onCamerasLockedChange,
  onMediaOverride,
  onPromote,
  onRoomAdmin,
  settings,
  isHost = canManage,
  bulkRemaining,
  onDecideAdmission,
  onMute,
  onRemove,
  participants,
  raisedHandUserIds,
  activeSpeakerIds = [],
  navigation,
  selfUserId,
  waiting,
}: {
  approved: MeetApprovedParticipant[];
  miraActive?: boolean;
  onForget: (userId: string) => void;
  canManage: boolean;
  onAdmitAll?: (confirmedEventExpiresAt?: number) => void;
  settingsClockSkew?: number;
  onDenyAll?: () => void;
  onSettingsChange?: (settings: Partial<MeetRoomSettings>) => void;
  onCamerasLockedChange?: (locked: boolean) => void;
  onMediaOverride?: (id: string, override: MediaOverride | null) => void;
  settings?: MeetRoomSettings;
  onPromote?: (userId: string) => void;
  onRoomAdmin?: (userId: string, admin: boolean) => Promise<void>;
  isHost?: boolean;
  bulkRemaining?: number;
  onDecideAdmission: (userId: string, admit: boolean) => void;
  onMute: (userId: string) => void;
  onRemove: (userId: string) => void;
  participants: MeetRealtimePresence[];
  raisedHandUserIds: string[];
  /** People the room reports as speaking now. */
  activeSpeakerIds?: readonly string[];
  /** Follow & Summon, for hosts and co-hosts to summon or lead one person. */
  navigation?: ParticipantNavigation;
  selfUserId: string | null;
  waiting: MeetRealtimeWaitingParticipant[];
}) {
  const t = useTranslations('meet.call');
  const locationOf = useParticipantLocation(participants);
  const now = Date.now() + settingsClockSkew;
  const event = (settings?.eventModeExpiresAt ?? 0) > now;
  const presenceOnly = settings?.transport === 'presence';
  const [search, setSearch] = useState('');
  const [openActions, setOpenActions] = useState<string | null>(null);
  const [chosenFilter, setFilter] = useState<AttendeesFilter>('all');
  const {
    trust,
    filter,
    counts,
    searchable,
    query,
    groups,
    waiting: visibleWaiting,
    miraMatches,
    away,
  } = attendeesView({
    approved,
    participants,
    waiting,
    raisedHandUserIds,
    selfUserId,
    isHost,
    canManage,
    filter: chosenFilter,
    search,
  });
  const raised = new Set(raisedHandUserIds);
  const speaking = new Set(activeSpeakerIds);
  const roomAdminAction = (person: MeetRealtimePresence) =>
    canReceiveMeetRoomAdmin(person) && (isHost || !person.roomAdmin)
      ? onRoomAdmin
      : undefined;
  const canAct = (person: MeetRealtimePresence) =>
    person.userId !== selfUserId && (canManage || !!roomAdminAction(person));
  const untrust = (person: MeetRealtimePresence) => {
    const entry = trust?.entryFor(person);
    return entry ? () => onForget(entry.userId) : undefined;
  };
  const keys = groups.flatMap((group) => group.people.map((p) => p.userId));
  const roving = useRovingRows(keys, (userId) => {
    const person = participants.find((entry) => entry.userId === userId);
    if (person && canAct(person)) setOpenActions(userId);
  });
  const keeper = useRosterFocusKeeper();
  const nothingFound =
    !!query.trim() &&
    !groups.length &&
    !visibleWaiting.length &&
    !(miraActive && miraMatches) &&
    !away.length;
  const alone =
    !query.trim() &&
    filter === 'all' &&
    !waiting.length &&
    !away.length &&
    participants.every((person) => person.userId === selfUserId);
  const noTrusted =
    !query.trim() && filter === 'trusted' && !groups.length && !away.length;

  return (
    <ScrollArea
      ref={keeper.root}
      onFocus={keeper.onFocus}
      onBlur={keeper.onBlur}
      data-testid="participants-panel-scroll"
      className={PEOPLE_PANEL_SCROLL_CLASS}
    >
      <AttendeesToolbar
        search={searchable ? search : undefined}
        onSearch={setSearch}
        onSearchKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          // Away rows count too: a search can match only trusted people
          // who are not in the call.
          const first =
            keeper.root.current?.querySelector<HTMLElement>(ROSTER_ROW_TARGETS);
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        filters={
          counts ? (
            <AttendeesFilterChips
              value={filter}
              onChange={setFilter}
              counts={counts}
            />
          ) : undefined
        }
        permissions={
          canManage && (onSettingsChange || onCamerasLockedChange) ? (
            <AttendeesPermissions
              settings={settings}
              isHost={isHost}
              onSettingsChange={onSettingsChange}
              onCamerasLockedChange={onCamerasLockedChange}
            />
          ) : undefined
        }
      />
      <div className="grid gap-2 px-2 py-2">
        {filter === 'trusted' && (
          <p className="px-2 text-muted-foreground text-xs">
            {t('approved_people_hint')}
          </p>
        )}
        {visibleWaiting.length > 0 && (
          <ParticipantsWaitingGroup
            waiting={visibleWaiting}
            now={now}
            event={event}
            isHost={isHost}
            eventExpiresAt={settings?.eventModeExpiresAt}
            bulkRemaining={bulkRemaining}
            onAdmitAll={onAdmitAll}
            onDenyAll={onDenyAll}
            onDecideAdmission={onDecideAdmission}
          />
        )}
        <MiraParticipantsRow
          miraActive={miraActive}
          canManage={canManage}
          queryMatches={miraMatches}
        />
        <div
          ref={(node) => {
            roving.container.current = node;
          }}
          onKeyDown={roving.onKeyDown}
          className="grid gap-2"
        >
          {groups.map((group) => (
            <AttendeeGroup
              key={group.key}
              id={`people-group-${group.key}`}
              icon={group.key === 'hosts' ? Crown : undefined}
              label={t(`people_panel.group_${group.key}`)}
              count={group.people.length}
            >
              {group.people.map((person) => (
                <ParticipantRow
                  key={person.userId}
                  person={person}
                  isSelf={person.userId === selfUserId}
                  speaking={speaking.has(person.userId)}
                  handRaised={raised.has(person.userId)}
                  showMedia={!presenceOnly}
                  location={locationOf(person)}
                  trusted={!!trust?.isTrusted(person)}
                  rowProps={roving.rowProps(person.userId)}
                  actions={
                    <>
                      {miraActive && !presenceOnly && (
                        <MiraAudioStatus participant={person} />
                      )}
                      {canAct(person) && (
                        <ParticipantActions
                          person={person}
                          settings={settings}
                          onMute={canManage ? onMute : undefined}
                          onRemove={canManage ? onRemove : undefined}
                          onMediaOverride={
                            canManage ? onMediaOverride : undefined
                          }
                          onPromote={isHost ? onPromote : undefined}
                          onRoomAdmin={roomAdminAction(person)}
                          onUntrust={untrust(person)}
                          navigation={navigation}
                          open={openActions === person.userId}
                          onOpenChange={(open) =>
                            setOpenActions(open ? person.userId : null)
                          }
                          triggerTabIndex={-1}
                        />
                      )}
                    </>
                  }
                />
              ))}
            </AttendeeGroup>
          ))}
        </div>
        {trust && <TrustedAwayGroup people={away} onForget={onForget} />}
        {noTrusted && <RosterNotice>{t('approved_empty')}</RosterNotice>}
        {alone && <RosterNotice>{t('lobby_nobody_here')}</RosterNotice>}
        {nothingFound && (
          <RosterNotice status>{t('room_tools.no_matches')}</RosterNotice>
        )}
      </div>
    </ScrollArea>
  );
}
