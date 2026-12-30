import React from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getMessages, type Locale } from '../../l10n';
import { resolveStoreUrl } from '../../logic/shared/storeUrl';
import {
  Button,
  Dialog,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { type AppVersionCheckResult, type AppVersionGateStatus } from './types';

export interface AppVersionGateScreenProps {
  gateStatus: AppVersionGateStatus;
  hasCompletedInitialCheck: boolean;
  shouldShowRecommendedPrompt: boolean;
  versionCheck?: AppVersionCheckResult | null;
  locale?: Locale;
  onOpenStore: (storeUrl: string) => void | Promise<void>;
  onDismissRecommended: () => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  children: React.ReactNode;
}

export function AppVersionGateScreen({
  gateStatus,
  hasCompletedInitialCheck,
  shouldShowRecommendedPrompt,
  versionCheck = null,
  locale = 'en',
  onOpenStore,
  onDismissRecommended,
  onActionError,
  children,
}: AppVersionGateScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const { isLocked, run } = useSubmitLock({ onError: onActionError });
  const validStoreUrl = versionCheck
    ? resolveStoreUrl(versionCheck.platform, versionCheck.storeUrl)
    : null;

  const handleRequiredUpdate = () => {
    if (!validStoreUrl) return;
    run(() => onOpenStore(validStoreUrl));
  };

  const handleConfirmRecommended = () => {
    run(async () => {
      if (validStoreUrl) {
        await onOpenStore(validStoreUrl);
      }
      await onDismissRecommended();
    });
  };

  const handleCancelRecommended = () => {
    run(() => onDismissRecommended());
  };

  if (!hasCompletedInitialCheck) {
    return (
      <SafeAreaView
        testID="app-version-checking"
        style={[styles.root, { backgroundColor: theme.colors.background }]}
      >
        <View style={{ padding: theme.mobile.gutter }}>
          <SkeletonRows count={4} loadingLabel={m.commonLoading} />
        </View>
      </SafeAreaView>
    );
  }

  if (gateStatus === 'update-required') {
    return (
      <SafeAreaView
        testID="app-version-required"
        style={[styles.root, { backgroundColor: theme.colors.background }]}
      >
        <View
          style={[
            styles.center,
            {
              paddingHorizontal: theme.space['6'],
              gap: theme.space['3'],
            },
          ]}
        >
          <Text variant="display-lg" align="center" accessibilityRole="header">
            {m.appUpdateRequiredTitle}
          </Text>
          <Text variant="body" tone="muted" align="center">
            {m.appUpdateRequiredMessage}
          </Text>
          <View style={{ width: '100%', marginTop: theme.space['3'] }}>
            <Button
              label={m.appUpdateNow}
              loading={isLocked}
              disabled={isLocked || validStoreUrl === null}
              onPress={handleRequiredUpdate}
              fullWidth
              testID="app-version-required-update"
            />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.root}>
      {children}
      <Dialog
        visible={
          gateStatus === 'update-recommended' && shouldShowRecommendedPrompt
        }
        title={m.appUpdateRecommendedTitle}
        description={m.appUpdateRecommendedMessage}
        confirmLabel={m.appUpdateNow}
        cancelLabel={m.appUpdateLater}
        confirmLoading={isLocked}
        onCancel={handleCancelRecommended}
        onConfirm={handleConfirmRecommended}
        testID="app-version-recommended-dialog"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
});
