import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Button, Sheet, Switch, Text, useTheme } from '../../ui';
import type { MeetEstimatedCosts, MeetSettingsRecord } from './types';

export interface MeetDetailSheetsProps {
  locale: Locale;
  settingsOpen: boolean;
  costsOpen: boolean;
  settingsValues: MeetSettingsRecord;
  estimatedCosts: MeetEstimatedCosts | null;
  savingSettings: boolean;
  settingsError?: string | null;
  refreshingCosts?: boolean;
  costsError?: string | null;
  onUpdateSetting: <K extends keyof MeetSettingsRecord>(
    key: K,
    value: MeetSettingsRecord[K]
  ) => void;
  onSaveSettings: () => void;
  onRefreshCosts?: () => void;
  onCloseSettings: () => void;
  onCloseCosts: () => void;
}

export function MeetDetailSheets({
  locale,
  settingsOpen,
  costsOpen,
  settingsValues,
  estimatedCosts,
  savingSettings,
  settingsError = null,
  refreshingCosts = false,
  costsError = null,
  onUpdateSetting,
  onSaveSettings,
  onRefreshCosts,
  onCloseSettings,
  onCloseCosts,
}: MeetDetailSheetsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <>
      <Sheet
        visible={settingsOpen}
        onClose={onCloseSettings}
        dismissDisabled={savingSettings}
        title={m.meetSettings}
        closeLabel={m.commonClose}
        testID="meet-settings-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          {settingsError ? (
            <Banner
              testID="meet-settings-error"
              title={settingsError}
              tone="error"
            />
          ) : null}
          <Switch
            testID="meet-setting-lock"
            label={m.meetLockRoom}
            disabled={savingSettings}
            value={settingsValues.lockRoom}
            onValueChange={(next) => onUpdateSetting('lockRoom', next)}
          />
          <Switch
            testID="meet-setting-save-chat"
            label={m.meetSaveChat}
            disabled={savingSettings}
            value={settingsValues.saveChat}
            onValueChange={(next) => onUpdateSetting('saveChat', next)}
          />
          <Switch
            testID="meet-setting-share-notes"
            label={m.meetShareNotes}
            disabled={savingSettings}
            value={settingsValues.shareNotes}
            onValueChange={(next) => onUpdateSetting('shareNotes', next)}
          />
          <Switch
            testID="meet-setting-recordings"
            label={m.meetRecordingAccess}
            description={m.meetRecordingAccessHint}
            disabled={savingSettings}
            value={settingsValues.shareRecordings}
            onValueChange={(next) => onUpdateSetting('shareRecordings', next)}
          />
          <Switch
            testID="meet-setting-participant-rec"
            label={m.meetParticipantRecording}
            description={m.meetParticipantRecordingHint}
            disabled={savingSettings}
            value={settingsValues.allowParticipantRecording}
            onValueChange={(next) =>
              onUpdateSetting('allowParticipantRecording', next)
            }
          />
          <Button
            testID="meet-settings-save"
            label={m.commonSave}
            variant="primary"
            loading={savingSettings}
            disabled={savingSettings}
            onPress={onSaveSettings}
            fullWidth
          />
        </View>
      </Sheet>

      <Sheet
        visible={costsOpen}
        onClose={onCloseCosts}
        dismissDisabled={refreshingCosts}
        title={m.meetEstimatedCosts}
        closeLabel={m.commonClose}
        testID="meet-costs-sheet"
      >
        <View style={{ gap: theme.space['2'] }}>
          {costsError ? (
            <Banner testID="meet-costs-error" title={costsError} tone="error" />
          ) : null}
          {estimatedCosts ? (
            <>
              <Banner title={m.meetPartialEstimate} tone="info" />
              <View style={styles.rowBetween}>
                <Text variant="small" tone="muted">
                  {m.meetSfuEgress}
                </Text>
                <Text variant="numeric">{estimatedCosts.sfuEgressLabel}</Text>
              </View>
              <View style={styles.rowBetween}>
                <Text variant="small" tone="muted">
                  {m.meetDurableRequests}
                </Text>
                <Text variant="numeric">
                  {estimatedCosts.durableRequestsLabel}
                </Text>
              </View>
              <View style={styles.rowBetween}>
                <Text variant="small" tone="muted">
                  {m.meetMiraCost}
                </Text>
                <Text variant="numeric">{estimatedCosts.miraCostLabel}</Text>
              </View>
              <View style={styles.rowBetween}>
                <Text variant="small" tone="muted">
                  {m.meetLiveCost}
                </Text>
                <Text variant="numeric">{estimatedCosts.liveCostLabel}</Text>
              </View>
              {estimatedCosts.hasUnpricedRequests ? (
                <Text variant="small" tone="muted">
                  {m.meetReviewUnpriced}
                </Text>
              ) : null}
              {onRefreshCosts ? (
                <Button
                  testID="meet-costs-refresh"
                  label={m.commonRefresh}
                  variant="outline"
                  loading={refreshingCosts}
                  disabled={refreshingCosts}
                  onPress={onRefreshCosts}
                  fullWidth
                />
              ) : null}
            </>
          ) : (
            <>
              <Text variant="body" tone="muted">
                {m.meetCostsUnavailable}
              </Text>
              {onRefreshCosts ? (
                <Button
                  testID="meet-costs-retry"
                  label={m.commonRetry}
                  variant="outline"
                  loading={refreshingCosts}
                  disabled={refreshingCosts}
                  onPress={onRefreshCosts}
                  fullWidth
                />
              ) : null}
            </>
          )}
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
