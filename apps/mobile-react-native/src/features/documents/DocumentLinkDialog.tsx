import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Dialog, Text, TextField, useTheme } from '../../ui';
import { validateDocumentLinkInput } from './documentEditHelpers';

export interface DocumentLinkDialogProps {
  /** Required account + workspace scope; drops draft and closes on change. */
  scopeKey: string;
  /** Current document id; drops draft and closes on change. */
  documentId: string;
  /** Active workspace id; allows own-workspace storage share file links. */
  workspaceId?: string | null;
  visible: boolean;
  initialUrl: string;
  locale?: Locale;
  onSave: (href: string | null) => void;
  onCancel: () => void;
  testID?: string;
}

/**
 * Link editor dialog matching Flutter `_LinkDialog` (`document_detail_page.dart:599-643`)
 * using the shared link validator for http/https (with host), mailto, plain tel,
 * and own-workspace file links. Empty input clears the link; everything else is
 * refused with a short message showing the address.
 */
export function DocumentLinkDialog({
  scopeKey,
  documentId,
  workspaceId = null,
  visible,
  initialUrl,
  locale = 'en',
  onSave,
  onCancel,
  testID = 'document-link-dialog',
}: DocumentLinkDialogProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const identity = `${scopeKey}:${documentId}`;

  const [value, setValue] = useState(() => (visible ? initialUrl : ''));
  const [showError, setShowError] = useState(false);

  const prevIdentityRef = useRef(identity);
  const prevVisibleRef = useRef(visible);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const identityChanged = prevIdentityRef.current !== identity;
    const justOpened = !prevVisibleRef.current && visible;
    const justClosed = prevVisibleRef.current && !visible;

    prevIdentityRef.current = identity;
    prevVisibleRef.current = visible;

    if (identityChanged) {
      setValue('');
      setShowError(false);
      if (visible) {
        onCancelRef.current();
      }
      return;
    }

    if (justOpened) {
      setValue(initialUrl);
      setShowError(false);
    } else if (justClosed) {
      setValue('');
      setShowError(false);
    }
  }, [identity, visible, initialUrl]);

  const validation = useMemo(
    () => validateDocumentLinkInput(value, { workspaceId }),
    [value, workspaceId]
  );

  const errorText =
    validation.kind === 'invalid' && (showError || value.trim().length > 0)
      ? formatMessage(
          m.documentsLinkInvalid,
          { address: validation.address },
          locale
        )
      : undefined;

  const helperText =
    validation.kind === 'clear' && initialUrl.trim().length > 0
      ? m.documentsLinkRemove
      : undefined;

  const handleConfirm = () => {
    if (validation.kind === 'clear') {
      onSave(null);
      return;
    }
    if (validation.kind === 'invalid') {
      setShowError(true);
      return;
    }
    onSave(validation.href);
  };

  return (
    <Dialog
      visible={visible}
      title={m.documentsLinkTitle}
      confirmLabel={m.commonSave}
      cancelLabel={m.commonCancel}
      onConfirm={handleConfirm}
      onCancel={onCancel}
      testID={testID}
    >
      <View style={{ gap: theme.space['2'] }}>
        <TextField
          testID="document-link-input"
          value={value}
          onChangeText={(next) => {
            setValue(next);
            if (showError) setShowError(false);
          }}
          placeholder={m.documentsLinkPlaceholder}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={handleConfirm}
          errorText={errorText}
          helperText={helperText}
          accessibilityLabel={m.documentsLinkTitle}
        />
        {validation.kind === 'valid' && validation.host !== null ? (
          <Text
            testID="document-link-host"
            variant="small"
            tone="muted"
            numberOfLines={1}
          >
            {formatMessage(
              m.documentsLinkHost,
              { host: validation.host },
              locale
            )}
          </Text>
        ) : null}
      </View>
    </Dialog>
  );
}
