import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { MAX_PROOF_IMAGES } from '../../logic/time-tracker/validation';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  Text,
  useTheme,
  type BadgeTone,
} from '../../ui';
import {
  extractSafeErrorMessage,
  formatProofFileSize,
  verifyHttpsProofUrl,
} from './partsHelpers';
import type { ProofImageState, TimeRequestProofImage } from './partsTypes';

export interface TimeRequestProofEditorProps {
  /** Account and workspace scope key; changing it closes source dialog and ignores late picker callbacks. */
  scopeKey: string;
  requestId: string;
  images: readonly TimeRequestProofImage[];
  maxImages?: number;
  disabled?: boolean;
  locale?: Locale;
  onPickFromGallery?: (
    remainingSlots: number
  ) =>
    | readonly TimeRequestProofImage[]
    | null
    | undefined
    | Promise<readonly TimeRequestProofImage[] | null | undefined>;
  onTakePhoto?: () =>
    | TimeRequestProofImage
    | null
    | undefined
    | Promise<TimeRequestProofImage | null | undefined>;
  /** Called only when the proof image has a checked `https://` URL. */
  onOpenImage?: (
    image: TimeRequestProofImage,
    verifiedHttpsUrl: string
  ) => void;
  onChangeImages: (next: readonly TimeRequestProofImage[]) => void;
}

function proofStateMeta(
  state: ProofImageState,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } {
  switch (state) {
    case 'existing':
      return { label: m.timerProofImageStateExisting, tone: 'neutral' };
    case 'pending':
      return { label: m.timerProofImageStatePending, tone: 'blue' };
    case 'uploading':
      return { label: m.timerProofImageStateUploading, tone: 'orange' };
    case 'uploaded':
      return { label: m.timerProofImageStateUploaded, tone: 'green' };
    case 'failed':
      return { label: m.timerProofImageStateFailed, tone: 'destructive' };
  }
}

/**
 * Proof-of-work image editor matching Flutter's `RequestImageEditor` (`request_image_editor.dart`).
 * Choosing, taking, and opening images are callbacks; each image displays name, size, and state;
 * only checked `https://` URLs are rendered as remote thumbnails or passed to `onOpenImage`.
 */
export function TimeRequestProofEditor({
  scopeKey,
  requestId,
  images,
  maxImages = MAX_PROOF_IMAGES,
  disabled = false,
  locale = 'en',
  onPickFromGallery,
  onTakePhoto,
  onOpenImage,
  onChangeImages,
}: TimeRequestProofEditorProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [sourceDialogOpen, setSourceDialogOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});

  const identity = `${scopeKey}::${requestId}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const imagesRef = useRef(images);
  imagesRef.current = images;

  useEffect(() => {
    setSourceDialogOpen(false);
    setPicking(false);
    setPickerError(null);
    setFailedThumbs({});
  }, [identity]);

  const remainingSlots = Math.max(0, maxImages - images.length);
  const hasPickerCallback = Boolean(onPickFromGallery || onTakePhoto);
  const canAddMore =
    !disabled && !picking && remainingSlots > 0 && hasPickerCallback;

  const appendImages = (incoming: readonly TimeRequestProofImage[]) => {
    if (incoming.length === 0) return;
    const current = imagesRef.current;
    const slots = Math.max(0, maxImages - current.length);
    if (slots <= 0) return;
    const accepted = incoming.slice(0, slots);
    onChangeImages([...current, ...accepted]);
  };

  const handleTakePhoto = async () => {
    if (!onTakePhoto || disabled || picking || remainingSlots <= 0) return;
    const startedIdentity = identityRef.current;
    setSourceDialogOpen(false);
    setPicking(true);
    setPickerError(null);
    try {
      const picked = await onTakePhoto();
      if (identityRef.current !== startedIdentity) return;
      if (picked) {
        appendImages([picked]);
      }
    } catch (error: unknown) {
      if (identityRef.current !== startedIdentity) return;
      setPickerError(
        extractSafeErrorMessage(error, m.commonSomethingWentWrong)
      );
    } finally {
      if (identityRef.current === startedIdentity) {
        setPicking(false);
      }
    }
  };

  const handlePickFromGallery = async () => {
    if (!onPickFromGallery || disabled || picking || remainingSlots <= 0)
      return;
    const startedIdentity = identityRef.current;
    setSourceDialogOpen(false);
    setPicking(true);
    setPickerError(null);
    try {
      const picked = await onPickFromGallery(remainingSlots);
      if (identityRef.current !== startedIdentity) return;
      if (picked && picked.length > 0) {
        appendImages(picked);
      }
    } catch (error: unknown) {
      if (identityRef.current !== startedIdentity) return;
      setPickerError(
        extractSafeErrorMessage(error, m.commonSomethingWentWrong)
      );
    } finally {
      if (identityRef.current === startedIdentity) {
        setPicking(false);
      }
    }
  };

  const handleRemove = (index: number) => {
    if (disabled) return;
    onChangeImages(images.filter((_, i) => i !== index));
  };

  const handleAddPress = () => {
    if (!canAddMore) return;
    setPickerError(null);
    if (onTakePhoto && onPickFromGallery) {
      setSourceDialogOpen(true);
      return;
    }
    if (onTakePhoto) {
      void handleTakePhoto();
      return;
    }
    void handlePickFromGallery();
  };

  return (
    <View style={{ gap: theme.space['2'] }} testID="time-request-proof-editor">
      <View style={styles.headerRow}>
        <Text
          testID="time-request-proof-count"
          variant="ui-sm"
          style={styles.flex}
        >
          {formatMessage(
            m.timerRequestProofImagesCount,
            { current: images.length, max: maxImages },
            locale
          )}
        </Text>
        <Button
          testID="time-request-add-image-button"
          label={m.timerRequestAddImage}
          size="sm"
          variant="outline"
          loading={picking}
          disabled={!canAddMore}
          onPress={handleAddPress}
        />
      </View>

      {pickerError ? (
        <Banner
          testID="time-request-proof-picker-error"
          tone="error"
          title={pickerError}
        />
      ) : null}

      {images.map((item, idx) => {
        const verifiedUrl = verifyHttpsProofUrl(item.url);
        const hasRejectedUrl = Boolean(
          item.url && item.url.trim().length > 0 && !verifiedUrl
        );
        const stateInfo = proofStateMeta(item.state, m);
        const sizeLabel = formatProofFileSize(
          item.sizeBytes,
          m.timerProofImageSizeUnknown
        );
        const thumbFailed = Boolean(verifiedUrl && failedThumbs[verifiedUrl]);
        const canOpen = Boolean(verifiedUrl && onOpenImage && !disabled);

        return (
          <Card key={item.id} testID={`time-request-proof-item-${item.id}`}>
            <View style={[styles.itemRow, { gap: theme.space['3'] }]}>
              <Pressable
                testID={`time-request-proof-open-${item.id}`}
                disabled={!canOpen}
                accessibilityRole="button"
                accessibilityLabel={formatMessage(
                  m.timerProofImageOpen,
                  { name: item.name },
                  locale
                )}
                accessibilityState={{ disabled: !canOpen }}
                onPress={() => {
                  if (verifiedUrl && onOpenImage) {
                    onOpenImage(item, verifiedUrl);
                  }
                }}
                style={[
                  styles.thumbBox,
                  {
                    borderRadius: theme.radius.md,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surfaceSunken,
                  },
                ]}
              >
                {verifiedUrl && !thumbFailed ? (
                  <Image
                    testID={`time-request-proof-thumb-img-${item.id}`}
                    source={{ uri: verifiedUrl }}
                    style={styles.thumbImage}
                    resizeMode="cover"
                    onError={() =>
                      setFailedThumbs((prev) => ({
                        ...prev,
                        [verifiedUrl]: true,
                      }))
                    }
                  />
                ) : (
                  <Ionicons
                    name={hasRejectedUrl ? 'shield-outline' : 'image-outline'}
                    size={22}
                    color={theme.colors.mutedForeground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                )}
              </Pressable>

              <View style={[styles.flex, { gap: theme.space['1'] }]}>
                <Text
                  testID={`time-request-proof-name-${item.id}`}
                  variant="ui-sm"
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                <View style={[styles.metaRow, { gap: theme.space['2'] }]}>
                  <Text
                    testID={`time-request-proof-size-${item.id}`}
                    variant="small"
                    tone="muted"
                  >
                    {sizeLabel}
                  </Text>
                  <Badge
                    testID={`time-request-proof-state-${item.id}`}
                    label={stateInfo.label}
                    tone={stateInfo.tone}
                    calm
                  />
                </View>
                {hasRejectedUrl ? (
                  <Text
                    testID={`time-request-proof-blocked-${item.id}`}
                    variant="small"
                    tone="destructive"
                  >
                    {m.timerProofImageUnverifiedUrl}
                  </Text>
                ) : null}
              </View>

              <IconButton
                testID={`time-request-proof-remove-${item.id}`}
                icon="close"
                accessibilityLabel={formatMessage(
                  m.timerProofImageRemove,
                  { name: item.name },
                  locale
                )}
                disabled={disabled}
                onPress={() => handleRemove(idx)}
              />
            </View>
          </Card>
        );
      })}

      <Dialog
        testID="time-request-image-source-dialog"
        visible={sourceDialogOpen}
        title={m.selectImageSource}
        confirmLabel={m.camera}
        cancelLabel={m.commonCancel}
        onConfirm={() => {
          void handleTakePhoto();
        }}
        onCancel={() => setSourceDialogOpen(false)}
      >
        <Button
          testID="time-request-source-gallery"
          label={m.gallery}
          variant="outline"
          onPress={() => {
            void handlePickFromGallery();
          }}
          fullWidth
        />
      </Dialog>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  thumbBox: {
    width: 56,
    height: 56,
    minWidth: 44,
    minHeight: 44,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
});
