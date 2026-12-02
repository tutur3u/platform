'use client';
import { Crown, SlidersHorizontal } from '@tuturuuu/icons';
import type {
  MeetApprovedParticipant,
  MeetRealtimePresence,
  MeetRealtimeWaitingParticipant,
  MeetRoomSettings,
} from '@tuturuuu/realtime/meet';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@tuturuuu/ui/accordion';
import { Input } from '@tuturuuu/ui/input';
import { ScrollArea } from '@tuturuuu/ui/scroll-area';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRovingRows } from '../hooks/use-roving-rows';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import {
  groupParticipants,
  matchesParticipantSearch,
} from '../lib/participant-groups';
import { MiraAudioStatus } from './mira-audio-status';
import { MiraParticipantsRow } from './mira-voice-bar';
import {
  ParticipantActions,
  type ParticipantNavigation,
} from './participant-actions';
import { ParticipantGroupHeader } from './participant-group-header';
import { ParticipantRow } from './participant-row';
import { useParticipantLocation } from '../hooks/use-participant-location';
import { ParticipantsWaitingGroup } from './participants-waiting-group';
import { RoomHostControls } from './room-host-controls';
import { RoomPermissionToggles } from './room-permission-toggles';

export { RoomPermissionToggles } from './room-permission-toggles';

/**
 * Radix wraps scroll content in a `display: table` div that grows to its
 * widest child, so rows never shrink and `truncate` never engages. Pin that
 * wrapper to the panel width so content truncates or wraps at any panel size.
 */
export const PEOPLE_PANEL_SCROLL_CLASS =
  'min-h-0 min-w-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block [&_[data-radix-scroll-area-viewport]>div]:!min-w-0 [&_[data-radix-scroll-area-viewport]>div]:w-full [&_[data-radix-scroll-area-viewport]>div]:max-w-full';

/** Rooms this size or larger get a search field. */
const SEARCH_FROM = 5;

type MediaOverride = NonNullable<MeetRoomSettings['mediaOverrides']>[string];

/**
 * The people tab: a searchable roster grouped into hosts and co-hosts,
 * speakers, attendees and (for people who manage the room) the waiting room.
 * Rows take one tab stop; arrow keys move between them and Enter opens the
 * focused person's actions, which list only what the viewer may do.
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
  /** The meeting creator makes or removes a room admin. */
  onRoomAdmin?: (userId: string, admin: boolean) => void;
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
  const labels = useLargeRoomLabels();
  const locationOf = useParticipantLocation(participants);
  const now = Date.now() + settingsClockSkew;
  const event = (settings?.eventModeExpiresAt ?? 0) > now;
  const presenceOnly = settings?.transport === 'presence';
  const [search, setSearch] = useState('');
  const [openActions, setOpenActions] = useState<string | null>(null);
  const searchable = participants.length + waiting.length >= SEARCH_FROM;
  const query = searchable ? search : '';
  const groups = groupParticipants({
    participants,
    query,
    raisedHandUserIds,
    selfUserId,
  });
  const visibleWaiting =
    canManage && waiting.length
      ? waiting.filter((entry) =>
          matchesParticipantSearch(entry.displayName, query)
        )
      : [];
  const showMira = miraActive && matchesParticipantSearch('Mira', query);
  const raised = new Set(raisedHandUserIds);
  const speaking = new Set(activeSpeakerIds);
  const canAct = (person: MeetRealtimePresence) =>
    canManage && person.userId !== selfUserId;
  const keys = groups.flatMap((group) => group.people.map((p) => p.userId));
  const roving = useRovingRows(keys, (userId) => {
    const person = participants.find((entry) => entry.userId === userId);
    if (person && canAct(person)) setOpenActions(userId);
  });
  const nothingFound =
    !!query.trim() && !groups.length && !visibleWaiting.length && !showMira;
  const alone =
    !query.trim() &&
    !waiting.length &&
    participants.every((person) => person.userId === selfUserId);

  return (
    <ScrollArea
      data-testid="participants-panel-scroll"
      className={PEOPLE_PANEL_SCROLL_CLASS}
    >
      {searchable && (
        <div className="sticky top-0 z-10 border-b bg-background/95 px-4 py-2 backdrop-blur">
          <Input
            type="search"
            aria-label={t('people_panel.search')}
            placeholder={t('people_panel.search')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowDown') return;
              const first =
                roving.container.current?.querySelector<HTMLElement>(
                  '[data-roving-row]'
                );
              if (!first) return;
              event.preventDefault();
              first.focus();
            }}
            className="h-8"
          />
        </div>
      )}
      <div className="grid gap-2 px-2 py-2">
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
          queryMatches={matchesParticipantSearch('Mira', query)}
        />
        <div
          ref={(node) => {
            roving.container.current = node;
          }}
          onKeyDown={roving.onKeyDown}
          className="grid gap-2"
        >
          {groups.map((group) => (
            <section
              key={group.key}
              aria-labelledby={`people-group-${group.key}`}
              className="grid gap-1"
            >
              <ParticipantGroupHeader
                id={`people-group-${group.key}`}
                icon={group.key === 'hosts' ? Crown : undefined}
                label={t(`people_panel.group_${group.key}`)}
                count={group.people.length}
              />
              <ul className="grid gap-0.5">
                {group.people.map((person) => (
                  <ParticipantRow
                    key={person.userId}
                    person={person}
                    isSelf={person.userId === selfUserId}
                    speaking={speaking.has(person.userId)}
                    handRaised={raised.has(person.userId)}
                    showMedia={!presenceOnly}
                    location={locationOf(person)}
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
                            onMute={onMute}
                            onRemove={onRemove}
                            onMediaOverride={onMediaOverride}
                            onPromote={isHost ? onPromote : undefined}
                            onRoomAdmin={isHost ? onRoomAdmin : undefined}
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
              </ul>
            </section>
          ))}
        </div>
        {alone && (
          <p className="px-2 py-4 text-center text-muted-foreground text-sm">
            {t('lobby_nobody_here')}
          </p>
        )}
        {nothingFound && (
          <p
            role="status"
            className="px-2 py-4 text-center text-muted-foreground text-sm"
          >
            {t('room_tools.no_matches')}
          </p>
        )}
      </div>
      {canManage && (onSettingsChange || onCamerasLockedChange) && (
        <Accordion type="single" collapsible className="border-t px-4">
          <AccordionItem value="room-permissions" className="border-0">
            <AccordionTrigger className="min-w-0 gap-2 text-sm">
              <span aria-hidden="true" className="shrink-0">
                <SlidersHorizontal className="size-4" />
              </span>
              <span className="min-w-0 flex-1 truncate text-left">
                {labels('settings_permissions')}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-3">
              <RoomPermissionToggles
                settings={settings}
                isHost={isHost}
                onSettingsChange={onSettingsChange}
                onCamerasLockedChange={onCamerasLockedChange}
              />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {isHost && <RoomHostControls approved={approved} onForget={onForget} />}
    </ScrollArea>
  );
}
