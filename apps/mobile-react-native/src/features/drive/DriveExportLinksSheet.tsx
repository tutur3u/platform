import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { DriveExportLinkActionsSheet } from './DriveExportLinkActionsSheet';
import {
  DriveExportLinksConfirm,
  DriveExportLinksList,
} from './DriveExportLinksList';
import {
  isMatchingDriveExportLinks,
  normalizeDrivePath,
  resolveExportLinkDurationSpec,
  resolveSafeHttpsUrl,
  sanitizeDriveErrorText,
  type DriveExportLinkItem,
  type DriveExportLinksData,
  type DriveExportLinksStatus,
} from './partsTypes';

export interface DriveExportLinksSheetProps {
  visible: boolean;
  /** Required account and workspace scope; resets state whenever it changes. */
  scopeKey: string;
  /** Target folder path to export links for. */
  folderPath: string;
  /** Permission matching server `manage_drive` check on export-links. */
  canManageDrive: boolean;
  status: DriveExportLinksStatus;
  data?: DriveExportLinksData | null;
  /** Required server-confirmed TTL in seconds passed by the host, or null if not confirmed. */
  ttlSeconds: number | null;
  offline?: boolean;
  errorMessage?: string | null;
  locale?: Locale;
  onCreateExportLinks?: (
    folderPath: string
  ) => void | DriveExportLinksData | Promise<void | DriveExportLinksData>;
  onCopyLink?: (url: string, file: DriveExportLinkItem) => void | Promise<void>;
  onShareLink?: (
    url: string,
    file: DriveExportLinkItem
  ) => void | Promise<void>;
  onOpenLink?: (url: string, file: DriveExportLinkItem) => void | Promise<void>;
  onRetry?: () => void;
  onActionError?: (error: unknown) => void;
  onClose: () => void;
}

interface SelectedExportLink {
  readonly file: DriveExportLinkItem;
  readonly safeUrl: string;
}

export function DriveExportLinksSheet(props: DriveExportLinksSheetProps) {
  const prevScopeKeyRef = useRef(props.scopeKey);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    if (prevScopeKeyRef.current !== props.scopeKey) {
      prevScopeKeyRef.current = props.scopeKey;
      if (props.visible) {
        onCloseRef.current();
      }
    }
  }, [props.scopeKey, props.visible]);

  const folderKey = normalizeDrivePath(props.folderPath);
  return (
    <DriveExportLinksSheetBody
      key={`${props.scopeKey}::${folderKey}`}
      {...props}
    />
  );
}

function DriveExportLinksSheetBody({
  visible,
  scopeKey,
  folderPath,
  canManageDrive,
  status,
  data = null,
  ttlSeconds,
  offline = false,
  errorMessage = null,
  locale = 'en',
  onCreateExportLinks,
  onCopyLink,
  onShareLink,
  onOpenLink,
  onRetry,
  onActionError,
  onClose,
}: DriveExportLinksSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedFolderPath = normalizeDrivePath(folderPath);
  const hasValidFolderPath = normalizedFolderPath.length > 0;
  const currentIdentity = `${scopeKey}::${normalizedFolderPath}`;

  const [resolvedData, setResolvedData] = useState<DriveExportLinksData | null>(
    null
  );
  const [selectedLink, setSelectedLink] = useState<SelectedExportLink | null>(
    null
  );
  const [createError, setCreateError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [linkActionError, setLinkActionError] = useState<string | null>(null);

  const sessionTokenRef = useRef(0);
  const activeIdentityRef = useRef(currentIdentity);
  const visibleRef = useRef(visible);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionTokenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    activeIdentityRef.current = currentIdentity;
    visibleRef.current = visible;
    if (!visible) {
      sessionTokenRef.current += 1;
      setSelectedLink(null);
      setResolvedData(null);
      setCreateError(null);
      setFeedback(null);
      setLinkActionError(null);
    }
  }, [currentIdentity, visible]);

  const isNoPermission = !canManageDrive || status === 'no-permission';

  useEffect(() => {
    if (isNoPermission) {
      sessionTokenRef.current += 1;
      setSelectedLink(null);
      setResolvedData(null);
    }
  }, [isNoPermission]);

  const isCurrentSession = (token: number, identity: string) =>
    mountedRef.current &&
    visibleRef.current &&
    sessionTokenRef.current === token &&
    activeIdentityRef.current === identity;

  const createLock = useSubmitLock({
    onError: (error) => onActionError?.(error),
  });

  const linkActionLock = useSubmitLock({
    onError: (error) => onActionError?.(error),
  });

  const matchedData = useMemo(() => {
    if (isNoPermission) return null;
    if (isMatchingDriveExportLinks(data, scopeKey, normalizedFolderPath)) {
      return data;
    }
    if (
      isMatchingDriveExportLinks(resolvedData, scopeKey, normalizedFolderPath)
    ) {
      return resolvedData;
    }
    return null;
  }, [data, isNoPermission, normalizedFolderPath, resolvedData, scopeKey]);

  const durationText = useMemo(() => {
    const spec = resolveExportLinkDurationSpec(ttlSeconds);
    if (spec === null) {
      return m.driveExportLinksDurationUnknown;
    }
    const template =
      spec.unit === 'days'
        ? m.driveExportLinksDurationDays
        : spec.unit === 'hours'
          ? m.driveExportLinksDurationHours
          : m.driveExportLinksDurationMinutes;
    return formatMessage(template, { count: spec.count }, locale);
  }, [
    locale,
    m.driveExportLinksDurationDays,
    m.driveExportLinksDurationHours,
    m.driveExportLinksDurationMinutes,
    m.driveExportLinksDurationUnknown,
    ttlSeconds,
  ]);

  const handleCreate = () => {
    if (
      !canManageDrive ||
      offline ||
      !onCreateExportLinks ||
      !hasValidFolderPath
    ) {
      return;
    }
    const token = sessionTokenRef.current;
    const identity = currentIdentity;
    setCreateError(null);
    setFeedback(null);
    createLock.run(async () => {
      try {
        const created = await onCreateExportLinks(normalizedFolderPath);
        if (!isCurrentSession(token, identity)) return;
        if (
          created &&
          isMatchingDriveExportLinks(created, scopeKey, normalizedFolderPath)
        ) {
          setResolvedData(created);
        }
      } catch (error) {
        if (!isCurrentSession(token, identity)) return;
        setCreateError(m.commonSomethingWentWrong);
        throw error;
      }
    });
  };

  const runLinkAction = (
    kind: 'copy' | 'share' | 'open',
    handler:
      | ((url: string, file: DriveExportLinkItem) => void | Promise<void>)
      | undefined
  ) => {
    if (!handler || !selectedLink || isNoPermission) return;
    const checkedUrl = resolveSafeHttpsUrl(selectedLink.safeUrl);
    if (!checkedUrl) {
      setLinkActionError(m.driveExportLinksInvalidUrl);
      return;
    }
    const targetFile = selectedLink.file;
    const token = sessionTokenRef.current;
    const identity = currentIdentity;
    setLinkActionError(null);

    linkActionLock.run(async () => {
      try {
        await handler(checkedUrl, targetFile);
        if (!isCurrentSession(token, identity)) return;
        if (kind === 'copy') setFeedback(m.driveLinkCopied);
        setSelectedLink(null);
      } catch (error) {
        if (!isCurrentSession(token, identity)) return;
        setLinkActionError(
          kind === 'open'
            ? m.settingsLinkOpenError
            : kind === 'copy'
              ? m.driveExportLinksCopyError
              : m.driveExportLinksShareError
        );
        throw error;
      }
    });
  };

  const isLoading =
    !isNoPermission && (status === 'loading' || createLock.isLocked);
  const hasSavedLinks = matchedData !== null && matchedData.files.length > 0;
  const hasError = status === 'error' || createError !== null;
  const isError = !isNoPermission && !isLoading && !hasSavedLinks && hasError;
  const isEmpty =
    !isNoPermission &&
    !isLoading &&
    !offline &&
    !isError &&
    (status === 'empty' ||
      (matchedData !== null && matchedData.files.length === 0));
  const isReady = !isNoPermission && !isLoading && hasSavedLinks;
  const isOfflineOnly =
    !isNoPermission && !isLoading && offline && !hasSavedLinks;
  const isConfirm =
    !isNoPermission &&
    !isLoading &&
    !isOfflineOnly &&
    !isError &&
    !isEmpty &&
    !isReady;
  const hasAnyLinkAction = Boolean(onCopyLink || onShareLink || onOpenLink);

  const safeErrorDescription = sanitizeDriveErrorText(
    createError ?? errorMessage,
    m.commonSomethingWentWrong
  );

  const handleRetry = () => {
    setCreateError(null);
    if (onRetry) onRetry();
    else handleCreate();
  };

  return (
    <>
      <Sheet
        visible={visible && selectedLink === null}
        onClose={() => {
          sessionTokenRef.current += 1;
          setSelectedLink(null);
          onClose();
        }}
        title={isNoPermission ? m.driveTitle : m.driveExportLinksTitle}
        closeLabel={m.commonClose}
        testID="drive-export-links-sheet"
        footer={
          isConfirm && canManageDrive ? (
            <Button
              label={m.driveExportLinksCreateAction}
              loading={createLock.isLocked}
              disabled={
                createLock.isLocked ||
                offline ||
                !onCreateExportLinks ||
                !hasValidFolderPath
              }
              onPress={handleCreate}
              fullWidth
              testID="drive-export-create-button"
            />
          ) : undefined
        }
      >
        {isNoPermission ? (
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={m.driveTitle}
            description={m.drivePermissionDenied}
            testID="drive-export-no-permission"
          />
        ) : isLoading ? (
          <SkeletonRows count={4} loadingLabel={m.commonLoading} />
        ) : isOfflineOnly ? (
          <EmptyState
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
            testID="drive-export-offline"
          />
        ) : isError ? (
          <ErrorState
            title={m.commonSomethingWentWrong}
            description={
              safeErrorDescription !== m.commonSomethingWentWrong
                ? safeErrorDescription
                : undefined
            }
            retryLabel={
              onRetry || (onCreateExportLinks && hasValidFolderPath)
                ? m.commonRetry
                : undefined
            }
            onRetry={handleRetry}
            testID="drive-export-error"
          />
        ) : isConfirm ? (
          <DriveExportLinksConfirm
            folderPath={normalizedFolderPath}
            durationText={durationText}
            locale={locale}
          />
        ) : isEmpty ? (
          <View style={{ gap: theme.space['2'] }}>
            {normalizedFolderPath.length > 0 ? (
              <Text
                variant="small"
                tone="muted"
                numberOfLines={2}
                testID="drive-export-folder-path"
              >
                {matchedData?.folderPath || normalizedFolderPath}
              </Text>
            ) : null}
            <EmptyState
              icon="folder-open-outline"
              tone="blue"
              title={m.driveExportLinksEmpty}
              testID="drive-export-empty"
            />
          </View>
        ) : isReady && matchedData ? (
          <DriveExportLinksList
            data={matchedData}
            durationText={durationText}
            offline={offline}
            feedback={feedback}
            errorText={hasError ? safeErrorDescription : null}
            onRetryError={
              hasError &&
              (onRetry || (onCreateExportLinks && hasValidFolderPath))
                ? handleRetry
                : undefined
            }
            hasAnyLinkAction={hasAnyLinkAction}
            locale={locale}
            onSelectLink={(file, safeUrl) => {
              setLinkActionError(null);
              setFeedback(null);
              setSelectedLink({ file, safeUrl });
            }}
          />
        ) : null}
      </Sheet>

      <DriveExportLinkActionsSheet
        visible={visible && !isNoPermission && selectedLink !== null}
        relativePath={selectedLink?.file.relativePath ?? null}
        busy={linkActionLock.isLocked}
        errorText={linkActionError}
        locale={locale}
        hasCopy={Boolean(onCopyLink)}
        hasShare={Boolean(onShareLink)}
        hasOpen={Boolean(onOpenLink)}
        onCopy={() => runLinkAction('copy', onCopyLink)}
        onShare={() => runLinkAction('share', onShareLink)}
        onOpen={() => runLinkAction('open', onOpenLink)}
        onClose={() => {
          if (!linkActionLock.isLocked) {
            setLinkActionError(null);
            setSelectedLink(null);
          }
        }}
      />
    </>
  );
}
