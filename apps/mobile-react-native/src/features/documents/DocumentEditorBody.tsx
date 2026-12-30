import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Sheet,
  Switch,
  Text,
  TextArea,
  TextField,
  useTheme,
} from '../../ui';
import type { ParsedDocumentContent } from './documentContent';

export interface DocumentEditorBodyProps {
  locale: Locale;
  nameValue: string;
  snapshot: ParsedDocumentContent;
  plainContent: string;
  blockEdits: Readonly<Record<number, string>>;
  saving: boolean;
  hasSaveHandler: boolean;
  onNameChange: (next: string) => void;
  onPlainContentChange: (next: string) => void;
  onBlockEditChange: (index: number, next: string) => void;
  onSave: () => void;
}

export function DocumentEditorBody({
  locale,
  nameValue,
  snapshot,
  plainContent,
  blockEdits,
  saving,
  hasSaveHandler,
  onNameChange,
  onPlainContentChange,
  onBlockEditChange,
  onSave,
}: DocumentEditorBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View style={{ gap: theme.space['3'] }}>
      <TextField
        testID="document-title-input"
        label={m.documentsDocumentName}
        placeholder={m.inputPlaceholderDocumentName}
        value={nameValue}
        onChangeText={onNameChange}
      />
      {snapshot.isTipTap ? (
        <View style={{ gap: theme.space['2'] }}>
          {snapshot.blocks.map((block) =>
            block.kind === 'text' ? (
              <TextArea
                key={block.index}
                testID={`document-block-input-${block.index}`}
                label={m.documentsEditor}
                placeholder={m.documentsContentHint}
                value={blockEdits[block.index] ?? block.originalText}
                onChangeText={(next) => onBlockEditChange(block.index, next)}
                minHeight={88}
              />
            ) : (
              <Card
                key={block.index}
                testID={`document-preserved-block-${block.index}`}
              >
                <Text variant="small" tone="muted">
                  {block.nodeType}
                </Text>
              </Card>
            )
          )}
        </View>
      ) : (
        <TextArea
          testID="document-content-input"
          label={m.documentsEditor}
          placeholder={m.documentsContentHint}
          value={plainContent}
          onChangeText={onPlainContentChange}
          minHeight={220}
        />
      )}
      {hasSaveHandler ? (
        <Button
          testID="document-save-button"
          label={saving ? m.documentsSaving : m.commonSave}
          variant="primary"
          loading={saving}
          disabled={saving}
          onPress={onSave}
          fullWidth
        />
      ) : null}
    </View>
  );
}

export interface DocumentShareSheetProps {
  visible: boolean;
  locale: Locale;
  isPublic: boolean;
  canManage: boolean;
  shareLocked: boolean;
  deleteLocked: boolean;
  shareError: string | null;
  hasTogglePublic: boolean;
  hasDelete: boolean;
  onClose: () => void;
  onTogglePublic: (next: boolean) => void;
  onPressDelete: () => void;
}

export function DocumentShareSheet({
  visible,
  locale,
  isPublic,
  canManage,
  shareLocked,
  deleteLocked,
  shareError,
  hasTogglePublic,
  hasDelete,
  onClose,
  onTogglePublic,
  onPressDelete,
}: DocumentShareSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={shareLocked}
      title={m.documentsShare}
      closeLabel={m.commonClose}
      testID="document-share-sheet"
    >
      <View style={{ gap: theme.space['4'] }}>
        {shareError ? (
          <Banner
            testID="document-share-error"
            title={shareError}
            tone="error"
          />
        ) : null}
        <Switch
          testID="document-public-switch"
          value={isPublic}
          onValueChange={onTogglePublic}
          disabled={!canManage || shareLocked || !hasTogglePublic}
          label={m.documentsPublic}
          description={
            isPublic
              ? m.documentsVisibilityPublic
              : m.documentsVisibilityPrivate
          }
        />
        {canManage && hasDelete ? (
          <Button
            testID="document-delete-trigger"
            label={m.documentsDelete}
            variant="destructive"
            disabled={deleteLocked}
            onPress={onPressDelete}
            fullWidth
          />
        ) : null}
      </View>
    </Sheet>
  );
}
