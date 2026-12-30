import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Sheet,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { processScanFrame, resolveInventoryScanCode } from './partsLogic';
import type {
  InventoryScanCameraPermission,
  InventoryScanCameraRenderProps,
  InventoryScanFrameState,
  InventoryScanResolveHandler,
} from './partsTypes';

export interface InventoryScanSheetProps {
  visible: boolean;
  /** Required account + workspace scope key; resets dedupe, input, and closes on change. */
  scopeKey: string;
  locale?: Locale;
  /** False on hosts without a camera scanner. */
  cameraSupported?: boolean;
  cameraPermission?: InventoryScanCameraPermission;
  /**
   * Injected camera surface. Mounted and started ONLY while `visible` is true,
   * `cameraSupported` is true, and `cameraPermission === 'granted'`.
   */
  renderCamera?: (props: InventoryScanCameraRenderProps) => React.ReactNode;
  onRequestCameraPermission?: () => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
  /**
   * Resolves a validated scan result (never called for unsupported URI schemes).
   * Returning `not-found` or `unsupported` displays feedback and never adds anything.
   */
  onResolveScan: InventoryScanResolveHandler;
  onSearchInstead?: () => void;
  onClose: () => void;
}

export function InventoryScanSheet({
  visible,
  scopeKey,
  locale = 'en',
  cameraSupported = true,
  cameraPermission = 'undetermined',
  renderCamera,
  onRequestCameraPermission,
  onOpenSettings,
  onResolveScan,
  onSearchInstead,
  onClose,
}: InventoryScanSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [manualCode, setManualCode] = useState('');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [runtimeCameraError, setRuntimeCameraError] = useState<
    'permission-denied' | 'unavailable' | null
  >(null);

  const frameStateRef = useRef<InventoryScanFrameState>({ activeCode: null });
  const resolvingRef = useRef(false);
  const requestTokenRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      requestTokenRef.current += 1;
      resolvingRef.current = false;
      frameStateRef.current = { activeCode: null };
      setManualCode('');
      setFeedbackError(null);
      setRuntimeCameraError(null);
      if (visible) {
        onCloseRef.current();
      }
    }
  }, [scopeKey, visible]);

  useEffect(() => {
    if (!visible) {
      requestTokenRef.current += 1;
      resolvingRef.current = false;
      frameStateRef.current = { activeCode: null };
      setManualCode('');
      setFeedbackError(null);
      setRuntimeCameraError(null);
    }
  }, [visible]);

  useEffect(() => {
    if (cameraPermission === 'granted') {
      setRuntimeCameraError(null);
    }
  }, [cameraPermission]);

  const activeLookupTokenRef = useRef(0);

  const { isLocked: isResolving, run: runResolve } = useSubmitLock({
    onError: (error) => {
      if (activeLookupTokenRef.current !== requestTokenRef.current) return;
      setFeedbackError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message.trim()
          : m.commonSomethingWentWrong
      );
    },
  });

  const dispatchCode = useCallback(
    (rawCode: string) => {
      const trimmed = rawCode.trim();
      const parsed = resolveInventoryScanCode(trimmed);
      if (parsed === null) return;

      if (parsed.kind === 'unsupported') {
        setFeedbackError(m.inventoryScanNotProduct);
        return;
      }

      runResolve(async () => {
        resolvingRef.current = true;
        const token = ++requestTokenRef.current;
        activeLookupTokenRef.current = token;
        setFeedbackError(null);
        try {
          const result = await onResolveScan(parsed, trimmed);
          if (requestTokenRef.current !== token) return;

          switch (result.status) {
            case 'found':
            case 'search':
              onCloseRef.current();
              return;
            case 'not-found':
              setFeedbackError(m.inventoryScanNotFound);
              return;
            case 'unsupported':
              setFeedbackError(m.inventoryScanNotProduct);
              return;
            case 'error':
              setFeedbackError(
                result.message?.trim() || m.commonSomethingWentWrong
              );
              return;
          }
        } finally {
          if (activeLookupTokenRef.current === token) {
            resolvingRef.current = false;
          }
        }
      });
    },
    [
      m.commonSomethingWentWrong,
      m.inventoryScanNotFound,
      m.inventoryScanNotProduct,
      onResolveScan,
      runResolve,
    ]
  );

  const handleCameraDetected = useCallback(
    (rawCode: string) => {
      if (!visible) return;
      if (rawCode.trim().length === 0) {
        frameStateRef.current = { activeCode: null };
        return;
      }
      if (resolvingRef.current) return;
      const decision = processScanFrame(frameStateRef.current, rawCode);
      if (!decision.accepted || decision.code === null) {
        frameStateRef.current = decision.nextState;
        return;
      }
      frameStateRef.current = decision.nextState;
      dispatchCode(decision.code);
    },
    [dispatchCode, visible]
  );

  const handleFrameEmpty = useCallback(() => {
    frameStateRef.current = { activeCode: null };
  }, []);

  const handleCameraError = useCallback(
    (reason: 'permission-denied' | 'unavailable') => {
      setRuntimeCameraError(reason);
    },
    []
  );

  const handleManualSubmit = useCallback(() => {
    dispatchCode(manualCode);
  }, [dispatchCode, manualCode]);

  const handleSearchInstead = useCallback(() => {
    onCloseRef.current();
    onSearchInstead?.();
  }, [onSearchInstead]);

  const effectivePermission: InventoryScanCameraPermission = !cameraSupported
    ? 'unavailable'
    : runtimeCameraError === 'permission-denied'
      ? 'denied'
      : runtimeCameraError === 'unavailable'
        ? 'unavailable'
        : cameraPermission;

  const cameraActive =
    visible && effectivePermission === 'granted' && Boolean(renderCamera);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.inventoryScanTitle}
      closeLabel={m.commonClose}
      dismissDisabled={isResolving}
      testID="inventory-scan-sheet"
    >
      <View style={{ gap: theme.space['4'] }}>
        <Text variant="body-sm" tone="muted">
          {m.inventoryScanHint}
        </Text>

        {feedbackError ? (
          <Banner
            tone="error"
            title={feedbackError}
            testID="inventory-scan-feedback-error"
          />
        ) : null}

        {cameraActive && renderCamera ? (
          <View
            testID="inventory-scan-camera-frame"
            style={[
              styles.cameraBox,
              {
                borderRadius: theme.radius.lg,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surfaceSunken,
              },
            ]}
          >
            {renderCamera({
              active: true,
              onCodeDetected: handleCameraDetected,
              onFrameEmpty: handleFrameEmpty,
              onError: handleCameraError,
            })}
          </View>
        ) : effectivePermission === 'undetermined' ? (
          <Card testID="inventory-scan-camera-idle">
            <View style={{ gap: theme.space['3'] }}>
              <Text variant="body-sm" tone="muted">
                {m.inventoryScanHint}
              </Text>
              {onRequestCameraPermission ? (
                <Button
                  label={m.inventoryScanStartCamera}
                  icon="camera-outline"
                  onPress={() => void onRequestCameraPermission()}
                  fullWidth
                  testID="inventory-scan-start-camera"
                />
              ) : null}
            </View>
          </Card>
        ) : effectivePermission === 'denied' ? (
          <Card testID="inventory-scan-permission-denied">
            <View style={{ gap: theme.space['3'] }}>
              <EmptyState
                icon="camera-outline"
                tone="orange"
                title={m.inventoryScanPermissionDeniedTitle}
                description={m.inventoryScanPermissionDeniedDescription}
                actionLabel={
                  onOpenSettings ? m.inventoryScanOpenSettings : undefined
                }
                onAction={
                  onOpenSettings ? () => void onOpenSettings() : undefined
                }
              />
              {onSearchInstead ? (
                <Button
                  label={m.inventoryScanSearchInstead}
                  variant="outline"
                  onPress={handleSearchInstead}
                  fullWidth
                  testID="inventory-scan-search-instead"
                />
              ) : null}
            </View>
          </Card>
        ) : (
          <Card testID="inventory-scan-unavailable">
            <EmptyState
              icon="camera-outline"
              tone="gray"
              title={m.inventoryScanUnavailable}
              actionLabel={
                onSearchInstead ? m.inventoryScanSearchInstead : undefined
              }
              onAction={onSearchInstead ? handleSearchInstead : undefined}
            />
          </Card>
        )}

        <View
          style={{ gap: theme.space['2'] }}
          testID="inventory-scan-manual-section"
        >
          <TextField
            label={m.inventoryScanManualLabel}
            value={manualCode}
            onChangeText={(next) => {
              setManualCode(next);
              if (feedbackError) setFeedbackError(null);
            }}
            placeholder={m.inventoryScanManualPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={handleManualSubmit}
            testID="inventory-scan-manual-input"
          />
          <Button
            label={m.inventoryScanManualSubmit}
            variant="secondary"
            loading={isResolving}
            disabled={isResolving || manualCode.trim().length === 0}
            onPress={handleManualSubmit}
            fullWidth
            testID="inventory-scan-manual-submit"
          />
        </View>
      </View>
    </Sheet>
  );
}

export interface InventoryScanQueryBannerProps {
  query: string;
  locale?: Locale;
  onClear: () => void;
  testID?: string;
}

export function InventoryScanQueryBanner({
  query,
  locale = 'en',
  onClear,
  testID = 'inventory-scan-query-banner',
}: InventoryScanQueryBannerProps) {
  const m = getMessages(locale);
  const trimmed = query.trim();
  if (trimmed.length === 0) return null;

  return (
    <Banner
      tone="info"
      icon="scan-outline"
      title={formatMessage(m.inventoryScanMatches, { code: trimmed }, locale)}
      actionLabel={m.commonClear}
      onAction={onClear}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  cameraBox: {
    width: '100%',
    aspectRatio: 1,
    overflow: 'hidden',
    borderWidth: 1,
  },
});
