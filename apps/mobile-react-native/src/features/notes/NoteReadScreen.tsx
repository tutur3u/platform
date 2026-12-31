import React from 'react';
import { FlatList, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  Screen,
  ScreenStateGate,
  type ScreenStatus,
  Text,
  useTheme,
} from '../../ui';
import type { TipTapNode } from '../documents/editTypes';
import { NoteFormattedBlock } from './NoteFormattedBlocks';

export type NoteReading =
  | { readonly kind: 'blocks'; readonly blocks: readonly TipTapNode[] }
  /** Encrypted: only the device or passphrase that locked it opens it. */
  | { readonly kind: 'locked' }
  /** Stored in a form this app does not know. */
  | { readonly kind: 'unreadable' };

export interface NoteReadScreenProps {
  readonly status: ScreenStatus;
  readonly offline?: boolean;
  readonly errorBanner?: string | null;
  readonly errorTitle?: string;
  readonly errorDescription?: string;
  /** What went wrong with the note on the screen. */
  readonly problem?: string | null;
  readonly locale?: Locale;
  readonly title: string;
  readonly updatedLabel: string;
  readonly reading: NoteReading | null;
  /** Next to the title. */
  readonly actions?: React.ReactNode;
  readonly refreshing?: boolean;
  readonly onRefresh?: () => void;
  readonly onRetry?: () => void;
  readonly onOpenLink: (url: string) => void;
  readonly onBack: () => void;
}

/** One note with its formatting, to read. */
export function NoteReadScreen({
  status,
  offline = false,
  errorBanner,
  errorTitle,
  errorDescription,
  problem,
  locale = 'en',
  title,
  updatedLabel,
  reading,
  actions,
  refreshing = false,
  onRefresh,
  onRetry,
  onOpenLink,
  onBack,
}: NoteReadScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const locked = reading?.kind === 'locked';
  const blocks = reading?.kind === 'blocks' ? reading.blocks : [];
  return (
    <Screen
      testID="note-read"
      title={locked ? m.notesLocked : title.trim() || m.notesUntitled}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={actions}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={reading !== null}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.notesEmpty,
          errorTitle: errorTitle ?? m.notesLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {problem ? (
          <View
            style={{
              paddingHorizontal: theme.mobile.gutter,
              paddingTop: theme.space['3'],
            }}
          >
            <Banner tone="error" title={problem} />
          </View>
        ) : null}
        <FlatList
          testID="note-read-blocks"
          data={blocks}
          keyExtractor={(_, index) => String(index)}
          initialNumToRender={20}
          refreshing={refreshing}
          onRefresh={onRefresh}
          contentContainerStyle={{
            flexGrow: 1,
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <Text variant="small" tone="muted">
              {updatedLabel}
            </Text>
          }
          ListEmptyComponent={
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <EmptyState
                icon={locked ? 'lock-closed-outline' : 'document-text-outline'}
                title={
                  locked
                    ? m.noteLockedBody
                    : reading?.kind === 'unreadable'
                      ? m.noteUnreadable
                      : m.noteBlank
                }
              />
            </View>
          }
          renderItem={({ item }) => (
            <NoteFormattedBlock
              node={item}
              locale={locale}
              onOpenLink={onOpenLink}
            />
          )}
        />
      </ScreenStateGate>
    </Screen>
  );
}
