import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  IconButton,
  Screen,
  ScreenStateGate,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { NoteEditorBody, type NoteEditorBodyProps } from './NoteEditorBody';
import {
  NoteEditorSheets,
  type NoteEditorSheetsProps,
} from './NoteEditorSheets';
import { NoteFormatToolbar } from './NoteFormatToolbar';
import type {
  NoteFormatActionId,
  NoteToolbarSelectionState,
} from './editTypes';

export interface NoteRichEditorLayoutProps {
  readonly scopeKey: string;
  readonly locked: boolean;
  readonly locale: Locale;
  readonly offline: boolean;
  readonly errorBanner: string | null;
  readonly isNoPermission: boolean;
  readonly activeNoteId: string | null;
  readonly effectiveGateStatus: ScreenStatus;
  readonly screenTitle: string;
  readonly canShowEditToggle: boolean;
  readonly editing: boolean;
  readonly anyLocked: boolean;
  readonly archived: boolean;
  readonly canArchive: boolean;
  readonly canDelete: boolean;
  readonly hasOnToggleArchive: boolean;
  readonly hasOnDelete: boolean;
  readonly canEditBody: boolean;
  readonly isSaving: boolean;
  readonly toolbarSelection: NoteToolbarSelectionState;
  readonly onBack?: () => void;
  readonly onToggleEditMode: () => void;
  readonly onToggleArchive: () => void;
  readonly onRequestDelete: () => void;
  readonly onRetry?: () => void;
  readonly onToolbarAction: (action: NoteFormatActionId) => void;
  readonly bodyProps: NoteEditorBodyProps;
  readonly sheetsProps: NoteEditorSheetsProps;
}

export function NoteRichEditorLayout({
  scopeKey,
  locked,
  locale,
  offline,
  errorBanner,
  isNoPermission,
  activeNoteId,
  effectiveGateStatus,
  screenTitle,
  canShowEditToggle,
  editing,
  anyLocked,
  archived,
  canArchive,
  canDelete,
  hasOnToggleArchive,
  hasOnDelete,
  canEditBody,
  isSaving,
  toolbarSelection,
  onBack,
  onToggleEditMode,
  onToggleArchive,
  onRequestDelete,
  onRetry,
  onToolbarAction,
  bodyProps,
  sheetsProps,
}: NoteRichEditorLayoutProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Screen
      testID="note-rich-editor-screen"
      title={screenTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        effectiveGateStatus !== 'ready' || activeNoteId === null ? undefined : (
          <View style={styles.headerActions}>
            {canShowEditToggle ? (
              <IconButton
                testID="note-edit-toggle"
                icon={editing ? 'checkmark-outline' : 'create-outline'}
                accessibilityLabel={editing ? m.notesDone : m.notesEdit}
                disabled={anyLocked}
                onPress={onToggleEditMode}
              />
            ) : null}
            {canArchive && hasOnToggleArchive ? (
              <IconButton
                testID="note-toggle-archive"
                icon={archived ? 'arrow-undo-outline' : 'archive-outline'}
                accessibilityLabel={archived ? m.notesRestore : m.notesArchive}
                disabled={anyLocked}
                onPress={onToggleArchive}
              />
            ) : null}
            {canDelete && hasOnDelete ? (
              <IconButton
                testID="note-delete"
                icon="trash-outline"
                accessibilityLabel={m.notesDelete}
                disabled={anyLocked}
                onPress={onRequestDelete}
              />
            ) : null}
          </View>
        )
      }
    >
      <ScreenStateGate
        status={effectiveGateStatus}
        offline={offline}
        hasSavedContent={!isNoPermission && activeNoteId !== null}
        errorBanner={isNoPermission ? null : errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.notesEmpty,
          errorTitle: m.notesLoadError,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={styles.flex}>
          {canShowEditToggle && editing ? (
            <NoteFormatToolbar
              scopeKey={scopeKey}
              locked={locked}
              selection={toolbarSelection}
              readOnly={!canEditBody}
              disabled={anyLocked}
              saving={isSaving}
              locale={locale}
              onAction={onToolbarAction}
            />
          ) : null}

          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['3'],
            }}
          >
            <NoteEditorBody {...bodyProps} />
          </ScrollView>
        </View>
      </ScreenStateGate>

      {!isNoPermission ? <NoteEditorSheets {...sheetsProps} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
