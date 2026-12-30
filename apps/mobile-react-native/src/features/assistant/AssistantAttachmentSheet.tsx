import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { ListRow, Sheet, useSubmitLock } from '../../ui';

export interface AssistantAttachmentSheetProps {
  /** Required account + workspace key; changing it closes the sheet and ignores late actions. */
  scopeKey: string;
  conversationId?: string | null;
  visible: boolean;
  locale?: Locale;
  hasAttachments: boolean;
  disabled?: boolean;
  offline?: boolean;
  onClose: () => void;
  onPickFiles: () => void | Promise<void>;
  onPickGalleryMedia: () => void | Promise<void>;
  onOpenCapture?: () => void | Promise<void>;
  onClearAttachments?: () => void | Promise<void>;
}

/**
 * Matches Flutter `AssistantAttachmentSheetBody` (`assistant_attachment_sheet_body.dart`):
 * Files, Photos & Videos Library, optional Capture & Record, and Clear attachments when any exist.
 */
export function AssistantAttachmentSheet({
  scopeKey,
  conversationId = null,
  visible,
  locale = 'en',
  hasAttachments,
  disabled = false,
  offline = false,
  onClose,
  onPickFiles,
  onPickGalleryMedia,
  onOpenCapture,
  onClearAttachments,
}: AssistantAttachmentSheetProps) {
  const m = getMessages(locale);
  const lock = useSubmitLock();
  const epochRef = useRef(0);
  const prevScopeRef = useRef(`${scopeKey}::${conversationId ?? ''}`);

  useEffect(() => {
    const nextKey = `${scopeKey}::${conversationId ?? ''}`;
    if (prevScopeRef.current !== nextKey) {
      prevScopeRef.current = nextKey;
      epochRef.current += 1;
      if (visible) onClose();
    }
  }, [scopeKey, conversationId, visible, onClose]);

  const runAction = (action: () => void | Promise<void>) => {
    if (disabled || offline) return;
    const captured = epochRef.current;
    lock.run(async () => {
      if (epochRef.current !== captured) return;
      onClose();
      await action();
    });
  };

  const blocked = disabled || offline || lock.isLocked;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.assistantAttachmentSheetTitle}
      closeLabel={m.commonClose}
      dismissDisabled={lock.isLocked}
      testID="assistant-attachment-sheet"
    >
      <View>
        <ListRow
          testID="assistant-attach-files"
          title={m.assistantAttachFilesSource}
          leadingIcon="attach-outline"
          leadingTone="blue"
          disabled={blocked}
          divider
          onPress={() => runAction(onPickFiles)}
        />
        <ListRow
          testID="assistant-attach-gallery"
          title={m.assistantAttachGalleryMediaAction}
          leadingIcon="images-outline"
          leadingTone="blue"
          disabled={blocked}
          divider={
            Boolean(onOpenCapture) ||
            (hasAttachments && Boolean(onClearAttachments))
          }
          onPress={() => runAction(onPickGalleryMedia)}
        />
        {onOpenCapture ? (
          <ListRow
            testID="assistant-attach-capture"
            title={m.assistantAttachCaptureAction}
            leadingIcon="camera-outline"
            leadingTone="blue"
            disabled={blocked}
            divider={hasAttachments && Boolean(onClearAttachments)}
            onPress={() => runAction(onOpenCapture)}
          />
        ) : null}
        {hasAttachments && onClearAttachments ? (
          <ListRow
            testID="assistant-attach-clear"
            title={m.assistantAttachmentClearAction}
            leadingIcon="trash-outline"
            leadingTone="destructive"
            destructive
            disabled={disabled || lock.isLocked}
            onPress={() => {
              const captured = epochRef.current;
              lock.run(async () => {
                if (epochRef.current !== captured) return;
                onClose();
                await onClearAttachments();
              });
            }}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

export interface AssistantCaptureSheetProps {
  /** Required account + workspace key; changing it closes the sheet and ignores late actions. */
  scopeKey: string;
  conversationId?: string | null;
  visible: boolean;
  locale?: Locale;
  cameraSupported: boolean;
  disabled?: boolean;
  offline?: boolean;
  onClose: () => void;
  onCapturePhoto?: () => void | Promise<void>;
  onCaptureVideo?: () => void | Promise<void>;
  onCaptureAudio?: () => void | Promise<void>;
}

/**
 * Matches Flutter `AssistantCaptureSheet` (`assistant_capture_sheet.dart`):
 * camera actions appear only when `cameraSupported` is true.
 */
export function AssistantCaptureSheet({
  scopeKey,
  conversationId = null,
  visible,
  locale = 'en',
  cameraSupported,
  disabled = false,
  offline = false,
  onClose,
  onCapturePhoto,
  onCaptureVideo,
  onCaptureAudio,
}: AssistantCaptureSheetProps) {
  const m = getMessages(locale);
  const lock = useSubmitLock();
  const epochRef = useRef(0);
  const prevScopeRef = useRef(`${scopeKey}::${conversationId ?? ''}`);

  useEffect(() => {
    const nextKey = `${scopeKey}::${conversationId ?? ''}`;
    if (prevScopeRef.current !== nextKey) {
      prevScopeRef.current = nextKey;
      epochRef.current += 1;
      if (visible) onClose();
    }
  }, [scopeKey, conversationId, visible, onClose]);

  const runAction = (action?: () => void | Promise<void>) => {
    if (!action || disabled || offline) return;
    const captured = epochRef.current;
    lock.run(async () => {
      if (epochRef.current !== captured) return;
      onClose();
      await action();
    });
  };

  const blocked = disabled || offline || lock.isLocked;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.assistantAttachCaptureAction}
      closeLabel={m.commonClose}
      dismissDisabled={lock.isLocked}
      testID="assistant-capture-sheet"
    >
      <View>
        {cameraSupported && onCapturePhoto ? (
          <ListRow
            testID="assistant-capture-photo"
            title={m.assistantCapturePhoto}
            leadingIcon="camera-outline"
            leadingTone="blue"
            disabled={blocked}
            divider
            onPress={() => runAction(onCapturePhoto)}
          />
        ) : null}
        {cameraSupported && onCaptureVideo ? (
          <ListRow
            testID="assistant-capture-video"
            title={m.assistantCaptureVideo}
            leadingIcon="videocam-outline"
            leadingTone="blue"
            disabled={blocked}
            divider={Boolean(onCaptureAudio)}
            onPress={() => runAction(onCaptureVideo)}
          />
        ) : null}
        {onCaptureAudio ? (
          <ListRow
            testID="assistant-capture-audio"
            title={m.assistantCaptureAudio}
            leadingIcon="mic-outline"
            leadingTone="blue"
            disabled={blocked}
            onPress={() => runAction(onCaptureAudio)}
          />
        ) : null}
      </View>
    </Sheet>
  );
}
