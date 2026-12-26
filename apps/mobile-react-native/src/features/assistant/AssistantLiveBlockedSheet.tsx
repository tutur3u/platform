import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Button, Sheet, Text, useSubmitLock, useTheme } from '../../ui';
import {
  isAppleStorePlatform,
  resolveCurrentLivePlatform,
  resolveLiveBlockedCopy,
  type AssistantLiveEligibility,
  type AssistantLivePlatform,
} from './callTypes';
import { resolveSafeToolUrl } from './toolUrl';

export interface AssistantLiveBlockedSheetProps {
  /** Account + workspace key; changing it resets in-flight action tracking. */
  scopeKey: string;
  visible: boolean;
  eligibility: AssistantLiveEligibility;
  locale?: Locale;
  /** Platform override (defaults to current runtime platform). */
  platform?: AssistantLivePlatform;
  /** Current clock override for deterministic reset-time formatting. */
  now?: Date;
  /** Optional HTTPS billing URL on Android for plan/credits refusals. */
  billingUrl?: string | null;
  /** Callback to open a verified HTTPS non-local billing URL on Android. */
  onOpenBillingUrl?: (url: string) => void | Promise<void>;
  /** Optional injected resting orb view. */
  orbView?: React.ReactNode;
  onClose: () => void;
}

/**
 * Explains why Mira Live cannot start for the billed workspace.
 * Apple store platforms (iOS/macOS) report access information only without
 * purchase or external billing prompts. Android may open a verified HTTPS
 * non-local billing URL through `onOpenBillingUrl`, displaying the host first.
 */
export function AssistantLiveBlockedSheet({
  scopeKey,
  visible,
  eligibility,
  locale = 'en',
  platform,
  now,
  billingUrl = null,
  onOpenBillingUrl,
  orbView,
  onClose,
}: AssistantLiveBlockedSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const epochRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const visibleRef = useRef(visible);
  const onCloseRef = useRef(onClose);
  visibleRef.current = visible;
  onCloseRef.current = onClose;
  const openLock = useSubmitLock();

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    epochRef.current += 1;
    if (visibleRef.current) {
      onCloseRef.current();
    }
  }, [scopeKey]);

  const targetPlatform = platform ?? resolveCurrentLivePlatform();
  const apple = isAppleStorePlatform(targetPlatform);
  const android = targetPlatform === 'android';
  const copy = resolveLiveBlockedCopy(eligibility, locale, {
    platform: targetPlatform,
    now,
  });

  const safeBillingLink =
    copy.isBillingReason && android && onOpenBillingUrl
      ? resolveSafeToolUrl(billingUrl)
      : null;
  const showManageOnWeb =
    copy.isBillingReason && !apple && safeBillingLink === null;
  const reasonCode = eligibility.reason ?? 'paused';

  const handleOpenBilling = () => {
    if (!safeBillingLink || !onOpenBillingUrl) return;
    const verified = resolveSafeToolUrl(safeBillingLink.href);
    if (!verified) return;
    const capturedEpoch = epochRef.current;
    openLock.run(async () => {
      onClose();
      if (epochRef.current !== capturedEpoch) return;
      await onOpenBillingUrl(verified.href);
    });
  };

  return (
    <Sheet
      testID={`live-blocked-${reasonCode}`}
      visible={visible}
      title={copy.title}
      closeLabel={m.commonClose}
      dismissDisabled={openLock.isLocked}
      onClose={onClose}
      footer={
        safeBillingLink ? (
          <View style={{ gap: theme.space['2'] }}>
            <Button
              testID="live-blocked-open-billing"
              label={m.assistantLiveBlockedOpenBilling}
              variant="primary"
              fullWidth
              loading={openLock.isLocked}
              onPress={handleOpenBilling}
            />
            <Button
              testID="live-blocked-not-now"
              label={m.assistantLiveBlockedNotNow}
              variant="ghost"
              fullWidth
              disabled={openLock.isLocked}
              onPress={onClose}
            />
          </View>
        ) : (
          <Button
            testID="live-blocked-got-it"
            label={m.assistantLiveBlockedGotIt}
            variant="primary"
            fullWidth
            onPress={onClose}
          />
        )
      }
    >
      <View style={[styles.body, { gap: theme.space['3'] }]}>
        <View style={styles.orbSlot} accessible={false}>
          {orbView ?? (
            <View
              style={[
                styles.idleOrb,
                {
                  backgroundColor: theme.hues.gray.calm,
                  borderColor: theme.hues.gray.fill,
                  borderRadius: theme.radius.full,
                },
              ]}
            >
              <Ionicons
                name="lock-closed-outline"
                size={32}
                color={theme.hues.gray.ink}
                accessible={false}
                importantForAccessibility="no"
              />
            </View>
          )}
        </View>

        <Text
          testID="live-blocked-body"
          variant="body"
          tone="muted"
          align="center"
        >
          {copy.body}
        </Text>

        {showManageOnWeb ? (
          <Text
            testID="live-blocked-manage-on-web"
            variant="body-sm"
            tone="muted"
            align="center"
          >
            {m.assistantLiveBlockedManageOnWeb}
          </Text>
        ) : null}

        {safeBillingLink ? (
          <Text
            testID="live-blocked-billing-host"
            variant="small"
            tone="muted"
            align="center"
          >
            {safeBillingLink.host}
          </Text>
        ) : null}

        {copy.billedTo ? (
          <Text testID="live-blocked-billed-to" variant="ui-sm" align="center">
            {copy.billedTo}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  orbSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  idleOrb: {
    width: 88,
    height: 88,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
