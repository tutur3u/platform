import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Card,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { DrivePreviewFallbackCard } from './DrivePreviewFallbackCard';
import {
  classifyDrivePreview,
  isMatchingDrivePreview,
  normalizeDrivePath,
  resolveSafeHttpsUrl,
  sanitizeDriveErrorText,
  type DrivePreviewFile,
  type DrivePreviewResource,
} from './partsTypes';
import { formatDriveBytes } from './types';

export interface DrivePreviewScreenProps {
  /** Required account and workspace scope; resets state whenever it changes. */
  scopeKey: string;
  status: ScreenStatus;
  file: DrivePreviewFile | null;
  /** Signed URL payload tagged with its scopeKey and filePath. */
  preview?: DrivePreviewResource | null;
  /** False when the member cannot view Drive files. */
  canViewDrive: boolean;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string | null;
  locale?: Locale;
  onOpenExternal?: (url: string) => void | Promise<void>;
  onShare?: (url: string) => void | Promise<void>;
  /** Optional host-supplied native PDF view used only when bytes sniff as PDF. */
  renderPdf?: (url: string, file: DrivePreviewFile) => React.ReactNode;
  onRetry?: () => void;
  onBack?: () => void;
  onActionError?: (error: unknown) => void;
}

export function DrivePreviewScreen(props: DrivePreviewScreenProps) {
  const fileKey = normalizeDrivePath(props.file?.path);
  return (
    <DrivePreviewScreenBody key={`${props.scopeKey}::${fileKey}`} {...props} />
  );
}

function DrivePreviewScreenBody({
  scopeKey,
  status,
  file,
  preview = null,
  canViewDrive,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  onOpenExternal,
  onShare,
  renderPdf,
  onRetry,
  onBack,
  onActionError,
}: DrivePreviewScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [imageFailed, setImageFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const currentIdentity = `${scopeKey}::${normalizeDrivePath(file?.path)}`;
  const activeIdentityRef = useRef(currentIdentity);
  const mountedRef = useRef(true);

  useEffect(() => {
    activeIdentityRef.current = currentIdentity;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, [currentIdentity]);

  const isNoPermission = !canViewDrive || status === 'no-permission';

  const matchedPreview = useMemo(() => {
    if (isNoPermission || !file) return null;
    return isMatchingDrivePreview(preview, scopeKey, file.path)
      ? preview
      : null;
  }, [file, isNoPermission, preview, scopeKey]);

  const safeUrl = useMemo(
    () =>
      matchedPreview ? resolveSafeHttpsUrl(matchedPreview.signedUrl) : null,
    [matchedPreview]
  );

  useEffect(() => {
    setImageFailed(false);
  }, [safeUrl]);

  const hasInvalidUrl = matchedPreview !== null && safeUrl === null;

  const openLock = useSubmitLock({
    onError: (error) => {
      if (
        !mountedRef.current ||
        activeIdentityRef.current !== currentIdentity
      ) {
        return;
      }
      setActionError(m.settingsLinkOpenError);
      onActionError?.(error);
    },
  });

  const shareLock = useSubmitLock({
    onError: (error) => {
      if (
        !mountedRef.current ||
        activeIdentityRef.current !== currentIdentity
      ) {
        return;
      }
      setActionError(m.drivePreviewActionError);
      onActionError?.(error);
    },
  });

  const actionBusy = openLock.isLocked || shareLock.isLocked;

  const effectiveStatus: ScreenStatus = (() => {
    if (isNoPermission) return 'no-permission';
    if (status === 'loading') return 'loading';
    if (status === 'error') return 'error';
    if (status === 'empty' || file === null) return 'empty';
    if (hasInvalidUrl) return 'error';
    if (matchedPreview === null) return offline ? 'empty' : 'loading';
    return 'ready';
  })();

  const hasSavedContent =
    !isNoPermission &&
    file !== null &&
    matchedPreview !== null &&
    safeUrl !== null;

  const displayName = file?.name.trim() || file?.path || m.driveTitle;
  const title = isNoPermission ? m.driveTitle : displayName;

  const classification = useMemo(
    () =>
      file && matchedPreview
        ? classifyDrivePreview(file, matchedPreview.sniffedType)
        : null,
    [file, matchedPreview]
  );

  const handleOpenExternal = () => {
    if (!onOpenExternal || !safeUrl || isNoPermission) return;
    const requestIdentity = currentIdentity;
    const targetUrl = safeUrl;
    setActionError(null);
    openLock.run(async () => {
      if (
        !mountedRef.current ||
        activeIdentityRef.current !== requestIdentity
      ) {
        return;
      }
      await onOpenExternal(targetUrl);
    });
  };

  const handleShare = () => {
    if (!onShare || !safeUrl || isNoPermission) return;
    const requestIdentity = currentIdentity;
    const targetUrl = safeUrl;
    setActionError(null);
    shareLock.run(async () => {
      if (
        !mountedRef.current ||
        activeIdentityRef.current !== requestIdentity
      ) {
        return;
      }
      await onShare(targetUrl);
    });
  };

  const sanitizedBanner = errorBanner
    ? sanitizeDriveErrorText(errorBanner, m.commonSomethingWentWrong)
    : null;

  const resolvedErrorTitle = hasInvalidUrl
    ? m.drivePreviewInvalidUrl
    : m.commonSomethingWentWrong;

  const resolvedErrorDescription = hasInvalidUrl
    ? undefined
    : errorDescription
      ? sanitizeDriveErrorText(errorDescription, m.commonSomethingWentWrong)
      : undefined;

  const showHeaderActions =
    effectiveStatus === 'ready' &&
    hasSavedContent &&
    Boolean(onShare || onOpenExternal);

  const fileTypeText = classification?.typeLabel ?? m.drivePreviewUnknownType;

  const fileSizeText =
    file && file.size !== undefined && file.size !== null
      ? formatDriveBytes(file.size, locale)
      : null;

  const canRenderInlineImage =
    classification?.kind === 'image' && !imageFailed && safeUrl !== null;

  const canRenderInlinePdf =
    classification?.kind === 'pdf' &&
    safeUrl !== null &&
    typeof renderPdf === 'function';

  return (
    <Screen
      title={title}
      onBack={onBack}
      backLabel={m.navBack}
      testID="drive-preview-screen"
      headerRight={
        showHeaderActions ? (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            {onShare ? (
              <IconButton
                icon="share-outline"
                accessibilityLabel={m.commonShare}
                disabled={actionBusy}
                onPress={handleShare}
                testID="drive-preview-header-share"
              />
            ) : null}
            {onOpenExternal ? (
              <IconButton
                icon="open-outline"
                accessibilityLabel={m.commonOpen}
                disabled={actionBusy}
                onPress={handleOpenExternal}
                testID="drive-preview-header-open"
              />
            ) : null}
          </View>
        ) : undefined
      }
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={sanitizedBanner}
        emptyIcon="document-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.drivePreviewUnavailable,
          errorTitle: resolvedErrorTitle,
          errorDescription: resolvedErrorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.driveTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {file && safeUrl ? (
          <ScrollView
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['3'],
            }}
            testID="drive-preview-content"
          >
            {actionError ? (
              <Banner
                tone="error"
                title={actionError}
                testID="drive-preview-action-error"
              />
            ) : null}

            {canRenderInlineImage ? (
              <Card testID="drive-preview-image-card">
                <View style={{ gap: theme.space['3'] }}>
                  <View
                    style={[
                      styles.imageFrame,
                      {
                        backgroundColor: theme.colors.surfaceSunken,
                        borderRadius: theme.radius.md,
                      },
                    ]}
                  >
                    <Image
                      source={{ uri: safeUrl }}
                      resizeMode="contain"
                      accessibilityLabel={displayName}
                      onError={() => {
                        if (
                          mountedRef.current &&
                          activeIdentityRef.current === currentIdentity
                        ) {
                          setImageFailed(true);
                        }
                      }}
                      style={styles.image}
                      testID="drive-preview-image"
                    />
                  </View>
                  <View style={{ gap: theme.space['1'] }}>
                    <Text variant="ui" numberOfLines={2}>
                      {displayName}
                    </Text>
                    <Text variant="small" tone="muted">
                      {[fileTypeText, fileSizeText, file.updatedAtLabel]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </View>
              </Card>
            ) : canRenderInlinePdf && renderPdf ? (
              <Card testID="drive-preview-pdf-card">
                <View style={{ gap: theme.space['3'] }}>
                  {renderPdf(safeUrl, file)}
                  <View style={{ gap: theme.space['1'] }}>
                    <Text variant="ui" numberOfLines={2}>
                      {displayName}
                    </Text>
                    <Text variant="small" tone="muted">
                      {[fileTypeText, fileSizeText, file.updatedAtLabel]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </View>
              </Card>
            ) : (
              <DrivePreviewFallbackCard
                fileName={displayName}
                fileTypeText={fileTypeText}
                fileSizeText={fileSizeText}
                classification={classification}
                locale={locale}
                opening={openLock.isLocked}
                disabled={actionBusy}
                onOpenExternal={onOpenExternal ? handleOpenExternal : undefined}
              />
            )}
          </ScrollView>
        ) : null}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  imageFrame: {
    width: '100%',
    height: 320,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
