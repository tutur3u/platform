import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Button, Sheet, TextArea, TextField, useTheme } from '../../ui';
import type { GuestLibraryKind } from './types';

export interface LibraryDraftValues {
  title: string;
  group: string;
  body: string;
}

export interface GuestLibraryEditorSheetProps {
  visible: boolean;
  isEditing: boolean;
  kind: GuestLibraryKind;
  locale: Locale;
  values: LibraryDraftValues;
  titleError: string | null;
  bodyError: string | null;
  saveError: string | null;
  saving: boolean;
  onUpdateField: <K extends keyof LibraryDraftValues>(
    key: K,
    value: LibraryDraftValues[K]
  ) => void;
  onClearTitleError: () => void;
  onClearBodyError: () => void;
  onSave: () => void;
  onClose: () => void;
}

export function GuestLibraryEditorSheet({
  visible,
  isEditing,
  kind,
  locale,
  values,
  titleError,
  bodyError,
  saveError,
  saving,
  onUpdateField,
  onClearTitleError,
  onClearBodyError,
  onSave,
  onClose,
}: GuestLibraryEditorSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const titleLabel =
    kind === 'chat'
      ? m.guestConversation
      : kind === 'drive'
        ? m.guestFilename
        : m.guestTitle;

  const groupLabel =
    kind === 'drive'
      ? m.driveFolderLabel
      : kind === 'cms'
        ? m.cmsSlug
        : kind === 'education'
          ? m.educationCourseNameLabel
          : m.guestParticipants;

  const bodyLabel =
    kind === 'chat'
      ? m.chatMessagePlaceholder
      : kind === 'meet'
        ? m.guestAgenda
        : m.guestDetails;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={saving}
      title={isEditing ? titleLabel : m.guestNew}
      closeLabel={m.commonClose}
      testID="guest-library-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        {saveError ? (
          <Banner
            testID="guest-library-save-error"
            title={saveError}
            tone="error"
          />
        ) : null}

        <TextField
          testID="guest-library-title"
          label={titleLabel}
          placeholder={titleLabel}
          maxLength={240}
          autoCorrect={false}
          editable={!saving}
          value={values.title}
          errorText={titleError ?? undefined}
          onChangeText={(next) => {
            onClearTitleError();
            onUpdateField('title', next);
          }}
        />

        {kind !== 'chat' ? (
          <TextField
            testID="guest-library-group"
            label={groupLabel}
            placeholder={groupLabel}
            maxLength={240}
            autoCorrect={false}
            editable={!saving}
            value={values.group}
            onChangeText={(next) => onUpdateField('group', next)}
          />
        ) : null}

        <TextArea
          testID="guest-library-body"
          label={bodyLabel}
          placeholder={bodyLabel}
          maxLength={20000}
          editable={!saving}
          value={values.body}
          errorText={bodyError ?? undefined}
          onChangeText={(next) => {
            onClearBodyError();
            onUpdateField('body', next);
          }}
        />

        <Button
          testID="guest-library-save"
          label={m.commonSave}
          variant="primary"
          loading={saving}
          disabled={saving}
          onPress={onSave}
          fullWidth
        />
      </View>
    </Sheet>
  );
}
