import React from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { useTheme } from '../../ui';
import type {
  MeetCallAdmission,
  MeetCallParticipant,
  MeetCallReaction,
  MeetCallScreenTile,
  MeetCallVideoSlot,
} from './callTypes';
import { MeetCallParticipantTile } from './MeetCallParticipantTile';

export interface MeetCallGridProps {
  admission: MeetCallAdmission;
  locale?: Locale;
  selfUserId: string;
  localName: string;
  localMicEnabled: boolean;
  localCameraEnabled: boolean;
  localHandRaised: boolean;
  localRecentReaction: MeetCallReaction | null;
  remoteParticipants: readonly MeetCallParticipant[];
  screenTiles: readonly MeetCallScreenTile[];
  renderVideoView?: (slot: MeetCallVideoSlot) => React.ReactNode;
}

export function MeetCallGrid({
  admission,
  locale = 'en',
  selfUserId,
  localName,
  localMicEnabled,
  localCameraEnabled,
  localHandRaised,
  localRecentReaction,
  remoteParticipants,
  screenTiles,
  renderVideoView,
}: MeetCallGridProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { width: viewportWidth } = useWindowDimensions();

  if (admission !== 'admitted') {
    return null;
  }

  const columns =
    viewportWidth >= 700
      ? 3
      : remoteParticipants.length === 0 && screenTiles.length === 0
        ? 1
        : 2;
  const tileBasis = columns === 3 ? '31%' : columns === 2 ? '48%' : '100%';

  return (
    <View
      testID="meet-call-grid"
      style={[styles.grid, { gap: theme.space['2'] }]}
    >
      <View style={{ flexBasis: tileBasis, flexGrow: 1 }}>
        <MeetCallParticipantTile
          testID="meet-tile-local"
          admission={admission}
          name={localName}
          micEnabled={localMicEnabled}
          cameraEnabled={localCameraEnabled}
          isLocal
          handRaised={localHandRaised}
          recentReaction={localRecentReaction}
          videoView={
            localCameraEnabled && renderVideoView
              ? renderVideoView({ kind: 'local', participantId: selfUserId })
              : null
          }
          locale={locale}
        />
      </View>

      {remoteParticipants.map((person) => (
        <View key={person.id} style={{ flexBasis: tileBasis, flexGrow: 1 }}>
          <MeetCallParticipantTile
            testID={`meet-tile-${person.id}`}
            admission={admission}
            name={person.name}
            micEnabled={person.micEnabled}
            cameraEnabled={Boolean(person.cameraEnabled)}
            handRaised={Boolean(person.handRaised)}
            recentReaction={person.recentReaction ?? null}
            videoView={
              renderVideoView
                ? renderVideoView({ kind: 'remote', participantId: person.id })
                : null
            }
            locale={locale}
          />
        </View>
      ))}

      {screenTiles.map((tile) => (
        <View key={tile.id} style={{ flexBasis: tileBasis, flexGrow: 1 }}>
          <MeetCallParticipantTile
            testID={`meet-screen-tile-${tile.id}`}
            admission={admission}
            name={`${tile.participantName} · ${m.meetShareScreen}`}
            micEnabled={false}
            isScreen
            videoView={
              renderVideoView
                ? renderVideoView({
                    kind: 'screen',
                    participantId: tile.participantId,
                    streamId: tile.id,
                  })
                : null
            }
            locale={locale}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
