import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Button, Dialog, Text, TextField, useTheme } from '../../ui';
import { validateNoteLinkUrl } from './noteChecklistAndLinks';
import { buildNotePartScopeId } from './partsTypes';
import type { NoteLinkDialogMode, NoteLinkDialogValue } from './editTypes';

export interface NoteLinkDialogProps {
  /** Required account + workspace scope; drops draft and closes on change. */
  scopeKey: string;
  /** Current note id; drops draft and closes on change. */
  noteId: string | null;
  /** Active workspace id; allows own-workspace storage share file links. */
  workspaceId?: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  visible: boolean;
  mode: NoteLinkDialogMode;
  initialText?: string;
  initialUrl?: string;
  readOnly?: boolean;
  locale?: Locale;
  /** Opens `NoteLinkPickerSheet` (shown only in `insert` mode when provided and not read-only). */
  onOpenLinkPicker?: () => void;
  /** Invoked ONLY when the user explicitly taps Open on a valid `https`/`http` link. */
  onOpenLink?: (href: string) => void;
  onConfirm: (value: NoteLinkDialogValue) => void;
  onCancel: () => void;
  testID?: string;
}

/**
 * Link insert / edit & open dialog matching Flutter `notes_page_links.dart:64-318`.
 * - Accepts `https://` and `http://` links only (`validateNoteLinkUrl`).
 * - Always displays the parsed target host before opening or saving.
 * - Opens links only through an explicit tap on `Open`.
 * - Drops draft and closes whenever `scopeKey`, `noteId`, or `locked` changes.
 */
export function NoteLinkDialog({
  scopeKey,
  noteId,
  workspaceId = null,
  locked,
  visible,
  mode,
  initialText = '',
  initialUrl = '',
  readOnly = false,
  locale = 'en',
  onOpenLinkPicker,
  onOpenLink,
  onConfirm,
  onCancel,
  testID = 'note-link-dialog',
}: NoteLinkDialogProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const identity = buildNotePartScopeId(scopeKey, noteId);

  const [label, setLabel] = useState(() =>
    !locked && visible ? initialText : ''
  );
  const [url, setUrl] = useState(() => (!locked && visible ? initialUrl : ''));
  const [showError, setShowError] = useState(false);

  const prevIdentityRef = useRef(identity);
  const prevVisibleRef = useRef(visible);
  const prevLockedRef = useRef(locked);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const identityChanged = prevIdentityRef.current !== identity;
    const lockedChanged = prevLockedRef.current !== locked;
    const justOpened = !prevVisibleRef.current && visible;
    const justClosed = prevVisibleRef.current && !visible;

    prevIdentityRef.current = identity;
    prevVisibleRef.current = visible;
    prevLockedRef.current = locked;

    if (locked || identityChanged || lockedChanged) {
      setLabel('');
      setUrl('');
      setShowError(false);
      if (visible && !locked) {
        onCancelRef.current();
      }
      return;
    }

    if (justOpened) {
      setLabel(initialText);
      setUrl(initialUrl);
      setShowError(false);
    } else if (justClosed) {
      setLabel('');
      setUrl('');
      setShowError(false);
    }
  }, [identity, locked, visible, initialText, initialUrl]);

  const validation = useMemo(
    () => validateNoteLinkUrl(url, { workspaceId }),
    [url, workspaceId]
  );

  if (locked) {
    return null;
  }

  const errorText =
    validation.kind === 'invalid' && (showError || url.trim().length > 0)
      ? formatMessage(
          m.documentsLinkInvalid,
          { address: validation.address },
          locale
        )
      : showError && validation.kind === 'clear'
        ? m.commonRequired
        : undefined;

  const handleConfirm = () => {
    if (readOnly) {
      onCancel();
      return;
    }
    if (validation.kind !== 'valid') {
      setShowError(true);
      return;
    }
    const trimmedLabel = label.trim();
    onConfirm({
      text: trimmedLabel.length > 0 ? trimmedLabel : validation.href,
      href: validation.href,
      host: validation.host,
      displayTarget: validation.displayTarget,
      scheme: validation.scheme,
    });
  };

  const handleOpenExternal = () => {
    if (validation.kind !== 'valid' || !onOpenLink) return;
    onOpenLink(validation.href);
  };

  return (
    <Dialog
      visible={visible}
      title={mode === 'insert' ? m.notesInsertLink : m.notesEditLink}
      confirmLabel={
        readOnly
          ? m.commonClose
          : mode === 'insert'
            ? m.notesInsertButton
            : m.notesSaveLink
      }
      cancelLabel={m.commonCancel}
      onConfirm={handleConfirm}
      onCancel={onCancel}
      testID={testID}
    >
      <View style={{ gap: theme.space['3'] }}>
        {mode === 'insert' && onOpenLinkPicker && !readOnly ? (
          <Button
            testID="note-link-work-button"
            label={m.notesLinkWork}
            icon="search-outline"
            variant="outline"
            onPress={onOpenLinkPicker}
            fullWidth
          />
        ) : null}

        <TextField
          testID="note-link-text-input"
          label={m.notesLinkText}
          value={label}
          onChangeText={setLabel}
          placeholder={m.inputPlaceholderLinkText}
          editable={!readOnly}
          accessibilityLabel={m.notesLinkText}
        />

        <TextField
          testID="note-link-url-input"
          label={m.notesLinkUrl}
          value={url}
          onChangeText={(next) => {
            setUrl(next);
            if (showError) setShowError(false);
          }}
          placeholder={m.inputPlaceholderLinkUrl}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!readOnly}
          returnKeyType="done"
          onSubmitEditing={handleConfirm}
          errorText={errorText}
          accessibilityLabel={m.notesLinkUrl}
        />

        {validation.kind === 'valid' ? (
          <View style={[styles.hostRow, { gap: theme.space['2'] }]}>
            <Text
              testID="note-link-host"
              variant="small"
              tone="muted"
              numberOfLines={1}
              style={styles.hostText}
            >
              {validation.host !== null
                ? formatMessage(
                    m.documentsLinkHost,
                    { host: validation.host },
                    locale
                  )
                : validation.displayTarget}
            </Text>
            {mode === 'edit' && onOpenLink ? (
              <Button
                testID="note-link-open-button"
                label={m.notesOpenLink}
                icon="open-outline"
                size="sm"
                variant="outline"
                onPress={handleOpenExternal}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  hostText: {
    flex: 1,
  },
});
