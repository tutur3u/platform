import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Avatar, Badge, Card, Text, useTheme, type IconName } from '../../ui';
import type { MeetCallAdmission, MeetCallReaction } from './callTypes';

export interface MeetCallParticipantTileProps {
  admission: MeetCallAdmission;
  name: string;
  micEnabled: boolean;
  cameraEnabled?: boolean;
  isLocal?: boolean;
  isScreen?: boolean;
  handRaised?: boolean;
  recentReaction?: MeetCallReaction | null;
  videoView?: React.ReactNode;
  locale?: Locale;
  testID?: string;
}

function getReactionVisual(
  reaction: MeetCallReaction | null | undefined,
  m: ReturnType<typeof getMessages>
): { icon: IconName; label: string } | null {
  switch (reaction) {
    case 'like':
      return { icon: 'thumbs-up', label: m.meetReactionLike };
    case 'heart':
      return { icon: 'heart', label: m.meetReactionHeart };
    case 'clap':
      return { icon: 'hand-left', label: m.meetReactionClap };
    case 'laugh':
      return { icon: 'happy', label: m.meetReactionLaugh };
    case 'wow':
      return { icon: 'sparkles', label: m.meetReactionWow };
    case 'celebrate':
      return { icon: 'ribbon', label: m.meetReactionCelebrate };
    default:
      return null;
  }
}

export function MeetCallParticipantTile({
  admission,
  name,
  micEnabled,
  cameraEnabled = false,
  isLocal = false,
  isScreen = false,
  handRaised = false,
  recentReaction = null,
  videoView = null,
  locale = 'en',
  testID,
}: MeetCallParticipantTileProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (admission !== 'admitted') {
    return null;
  }

  const reactionVisual = getReactionVisual(recentReaction, m);
  const hasVideo = Boolean(videoView);

  return (
    <Card
      testID={testID}
      padded={false}
      style={[
        styles.tile,
        {
          backgroundColor: theme.colors.surfaceSunken,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.lg,
        },
      ]}
    >
      <View style={styles.mediaArea}>
        {hasVideo ? (
          <View style={styles.videoHost}>{videoView}</View>
        ) : (
          <View style={styles.avatarFallback}>
            <Avatar name={name} size={56} tone={isLocal ? 'teal' : 'blue'} />
          </View>
        )}

        {handRaised || reactionVisual ? (
          <View
            testID={testID ? `${testID}-signals` : undefined}
            style={[
              styles.signalOverlay,
              {
                top: theme.space['2'],
                right: theme.space['2'],
                gap: theme.space['1'],
              },
            ]}
          >
            {handRaised ? (
              <View
                style={[
                  styles.signalPill,
                  {
                    backgroundColor: theme.hues.yellow.calm,
                    borderRadius: theme.radius.md,
                    paddingHorizontal: theme.space['2'],
                    paddingVertical: theme.space['1'],
                    gap: theme.space['1'],
                  },
                ]}
              >
                <Ionicons
                  name="hand-left"
                  size={14}
                  color={theme.hues.yellow.ink}
                  accessible={false}
                  importantForAccessibility="no"
                />
                <Text variant="small" tone="yellow">
                  {m.meetRaiseHand}
                </Text>
              </View>
            ) : null}
            {reactionVisual ? (
              <View
                style={[
                  styles.signalPill,
                  {
                    backgroundColor: theme.hues.purple.calm,
                    borderRadius: theme.radius.md,
                    paddingHorizontal: theme.space['2'],
                    paddingVertical: theme.space['1'],
                    gap: theme.space['1'],
                  },
                ]}
              >
                <Ionicons
                  name={reactionVisual.icon}
                  size={14}
                  color={theme.hues.purple.ink}
                  accessible={false}
                  importantForAccessibility="no"
                />
                <Text variant="small" tone="purple">
                  {reactionVisual.label}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      <View
        style={[
          styles.footer,
          {
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['2'],
            backgroundColor: theme.colors.surface,
            borderTopColor: theme.colors.border,
            gap: theme.space['1.5'],
          },
        ]}
      >
        <Text variant="ui-sm" numberOfLines={1}>
          {name}
        </Text>
        <View style={[styles.badgeRow, { gap: theme.space['1'] }]}>
          {isScreen ? (
            <Badge label={m.meetShareScreen} tone="blue" calm />
          ) : (
            <>
              <Badge
                label={micEnabled ? m.meetMicOnStatus : m.meetMicMutedStatus}
                tone={micEnabled ? 'green' : 'neutral'}
                calm
              />
              {isLocal && cameraEnabled ? (
                <Badge label={m.meetCameraOnStatus} tone="teal" calm />
              ) : null}
            </>
          )}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  tile: {
    overflow: 'hidden',
    minHeight: 160,
  },
  mediaArea: {
    minHeight: 108,
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  videoHost: {
    width: '100%',
    minHeight: 108,
  },
  avatarFallback: {
    paddingVertical: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signalOverlay: {
    position: 'absolute',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  signalPill: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
