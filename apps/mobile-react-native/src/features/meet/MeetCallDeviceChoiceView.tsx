import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Button, EmptyState, Text, useTheme } from '../../ui';
import type { MeetCallAdmission, MeetCallDeviceJoinMode } from './callTypes';

export interface MeetCallDeviceChoiceViewProps {
  admission: MeetCallAdmission;
  locale?: Locale;
  offline: boolean;
  locked: boolean;
  error: string | null;
  onChooseDevice?: (mode: MeetCallDeviceJoinMode) => void;
}

export function MeetCallDeviceChoiceView({
  admission,
  locale = 'en',
  offline,
  locked,
  error,
  onChooseDevice,
}: MeetCallDeviceChoiceViewProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (admission !== 'admitted') {
    return null;
  }

  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        { padding: theme.mobile.gutter, gap: theme.space['3'] },
      ]}
    >
      <EmptyState
        testID="meet-device-choice"
        icon="phone-portrait-outline"
        tone="blue"
        title={m.meetDeviceAlreadyJoined}
        description={m.meetDeviceChoiceHint}
      />
      {error ? (
        <Banner testID="meet-device-choice-error" tone="error" title={error} />
      ) : null}
      <Button
        testID="meet-switch-device-btn"
        label={m.meetSwitchDevice}
        variant="primary"
        loading={locked}
        disabled={offline || locked || !onChooseDevice}
        onPress={onChooseDevice ? () => onChooseDevice('switch') : undefined}
        fullWidth
      />
      <Button
        testID="meet-join-another-device-btn"
        label={m.meetJoinAnotherDevice}
        variant="outline"
        disabled={offline || locked || !onChooseDevice}
        onPress={
          onChooseDevice ? () => onChooseDevice('additional') : undefined
        }
        fullWidth
      />
      <Text variant="body-sm" tone="muted" align="center">
        {m.meetDeviceEchoHint}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
