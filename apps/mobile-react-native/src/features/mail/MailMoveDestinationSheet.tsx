import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  ErrorState,
  ListRow,
  Section,
  Sheet,
  SkeletonRows,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import {
  buildMailMoveDestinations,
  resolveActionErrorMessage,
} from './organizeHelpers';
import type { MailFolderRecord, MailMoveDestination } from './organizeTypes';

export interface MailMoveDestinationSheetProps {
  /** Account + workspace scope key; changing it clears errors and ignores late moves. */
  scopeKey: string;
  /** Mailbox identifier; changing it clears errors and ignores late moves. */
  mailboxId: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  sourceFolder?: string | null;
  folders: readonly MailFolderRecord[];
  canMove?: boolean;
  moving?: boolean;
  onMove: (destination: MailMoveDestination) => void | Promise<void>;
  onRetry?: () => void;
  onClose: () => void;
}

export function MailMoveDestinationSheet({
  scopeKey,
  mailboxId,
  visible,
  status,
  offline = false,
  locale = 'en',
  sourceFolder,
  folders,
  canMove = false,
  moving = false,
  onMove,
  onRetry,
  onClose,
}: MailMoveDestinationSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const scopeIdentity = `${scopeKey}:${mailboxId}:${sourceFolder ?? ''}`;
  const ownerScopeKey = `${scopeKey}:${mailboxId}`;
  const activeScopeRef = useRef(scopeIdentity);
  activeScopeRef.current = scopeIdentity;
  const prevOwnerScopeRef = useRef(ownerScopeKey);
  const prevVisibleRef = useRef(visible);
  const wasVisible = prevVisibleRef.current;

  const [moveError, setMoveError] = useState<string | null>(null);

  useEffect(() => {
    prevVisibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    setMoveError(null);
  }, [scopeIdentity, visible]);

  useEffect(() => {
    if (prevOwnerScopeRef.current === ownerScopeKey) return;
    prevOwnerScopeRef.current = ownerScopeKey;
    setMoveError(null);
    if (wasVisible && visible) {
      onClose();
    }
  }, [onClose, ownerScopeKey, visible, wasVisible]);

  const moveLock = useSubmitLock({
    locked: moving,
  });

  const destinations = useMemo(
    () => buildMailMoveDestinations(sourceFolder, folders),
    [folders, sourceFolder]
  );

  const effectiveStatus: ScreenStatus =
    !canMove || status === 'no-permission'
      ? 'no-permission'
      : status === 'ready' && destinations.length === 0
        ? 'empty'
        : status;

  const destinationLabel = (dest: MailMoveDestination): string => {
    switch (dest.systemKey) {
      case 'inbox':
        return m.mailInbox;
      case 'archive':
        return m.mailArchive;
      case 'trash':
        return m.mailTrash;
      default:
        return dest.name ?? m.mailFolders;
    }
  };

  const destinationIcon = (dest: MailMoveDestination): IconName => {
    switch (dest.systemKey) {
      case 'inbox':
        return 'mail-outline';
      case 'archive':
        return 'archive-outline';
      case 'trash':
        return 'trash-outline';
      default:
        return 'folder-outline';
    }
  };

  const destinationKey = (dest: MailMoveDestination): string =>
    dest.systemKey ? `system-${dest.systemKey}` : `folder-${dest.folderId}`;

  const handleSelect = (dest: MailMoveDestination) => {
    if (effectiveStatus !== 'ready' || moveLock.isLocked) return;
    const submitScope = activeScopeRef.current;
    setMoveError(null);
    moveLock.run(async () => {
      try {
        await onMove(dest);
        if (activeScopeRef.current !== submitScope) return;
        onClose();
      } catch (error: unknown) {
        if (activeScopeRef.current !== submitScope) return;
        setMoveError(resolveActionErrorMessage(error, m.mailActionFailed));
      }
    });
  };

  const renderBody = () => {
    if (effectiveStatus === 'no-permission') {
      return (
        <EmptyState
          testID="mail-move-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.mailTitle}
          description={m.mailAccessRequired}
        />
      );
    }

    if (effectiveStatus === 'loading' && !offline) {
      return <SkeletonRows count={4} loadingLabel={m.commonLoading} />;
    }

    if (effectiveStatus === 'error' && !(offline && destinations.length > 0)) {
      return offline ? (
        <EmptyState
          testID="mail-move-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : (
        <ErrorState
          testID="mail-move-error"
          title={m.mailLoadFailed}
          description={m.mailLoadFailedDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (effectiveStatus === 'empty') {
      return (
        <EmptyState
          testID="mail-move-empty"
          icon="folder-outline"
          tone="blue"
          title={m.mailMoveNoDestinations}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="mail-move-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
          />
        ) : null}

        {moveError ? (
          <Banner
            testID="mail-move-error-banner"
            tone="error"
            title={moveError}
          />
        ) : null}

        <Section grouped>
          {destinations.map((dest, idx) => {
            const key = destinationKey(dest);
            return (
              <ListRow
                key={key}
                testID={`mail-move-option-${key}`}
                title={destinationLabel(dest)}
                leadingIcon={destinationIcon(dest)}
                destructive={dest.systemKey === 'trash'}
                disabled={moveLock.isLocked}
                divider={idx < destinations.length - 1}
                onPress={() => handleSelect(dest)}
              />
            );
          })}
        </Section>
      </View>
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={effectiveStatus === 'no-permission' ? m.mailTitle : m.mailMove}
      closeLabel={m.commonClose}
      dismissDisabled={moveLock.isLocked}
      testID="mail-move-sheet"
    >
      {renderBody()}
    </Sheet>
  );
}
