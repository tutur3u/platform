import React, { useEffect } from 'react';
import {
  BackHandler,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Section,
  Tabs,
  Text,
  TextArea,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  SlidesAccess,
  SlidesEditableDeck,
  SlidesEditorPane,
  SlidesImageSourceResolver,
  SlidesRenameRequest,
  SlidesRenameResult,
  SlidesSaveRequest,
  SlidesSaveResult,
  SlidesSaveState,
} from './editTypes';
import { SlidesEditorDialogs } from './SlidesEditorDialogs';
import { SlidesPresenterOverlay } from './SlidesPresenterOverlay';
import { SlidesSlidePreview } from './SlidesSlidePreview';
import { SlidesSlideStrip } from './SlidesSlideStrip';
import { useSlidesEditorState } from './useSlidesEditorState';

const WIDE_BREAKPOINT = 840;

export interface SlidesEditorScreenProps {
  /** Account + workspace key; changing it resets all drafts, dialogs, and ignores late answers. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  deck: SlidesEditableDeck | null;
  access: SlidesAccess;
  saving?: boolean;
  onSave?: (
    request: SlidesSaveRequest
  ) => SlidesSaveResult | Promise<SlidesSaveResult>;
  onReloadLatest?: () =>
    | SlidesEditableDeck
    | null
    | void
    | Promise<SlidesEditableDeck | null | void>;
  onRenameTitle?: (
    request: SlidesRenameRequest
  ) => SlidesRenameResult | void | Promise<SlidesRenameResult | void>;
  onOpenLink?: (url: string) => void;
  resolveImageSource?: SlidesImageSourceResolver;
  onRetry?: () => void;
  onBack?: () => void;
  /** Minimum interval between consecutive unedited Add Slide taps to prevent accidental double-add. */
  addSlideGuardMs?: number;
}

function saveStateLabel(
  m: ReturnType<typeof getMessages>,
  state: SlidesSaveState
): string {
  switch (state) {
    case 'saved':
      return m.officeSaved;
    case 'dirty':
      return m.officeUnsaved;
    case 'saving':
      return m.officeSaving;
    case 'error':
      return m.officeSaveFailed;
  }
}

export function SlidesEditorScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  deck,
  access,
  saving = false,
  onSave,
  onReloadLatest,
  onRenameTitle,
  onOpenLink,
  resolveImageSource,
  onRetry,
  onBack,
  addSlideGuardMs,
}: SlidesEditorScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { width } = useWindowDimensions();
  const isWide = width >= WIDE_BREAKPOINT;

  const editor = useSlidesEditorState({
    scopeKey,
    status,
    offline,
    locale,
    deck,
    access,
    saving,
    onSave,
    onReloadLatest,
    onRenameTitle,
    onBack,
    addSlideGuardMs,
  });

  useEffect(() => {
    if (!onBack || editor.presenting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      editor.handleBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, editor.presenting, editor.handleBack]);

  const trimmedNotes = editor.selectedSlide?.speakerNotes.trim() ?? '';
  const screenTitle =
    editor.effectiveStatus === 'no-permission' ||
    (editor.activeDeck !== null && editor.activeDeck.kind !== 'slides')
      ? m.officeSlidesTitle
      : editor.currentTitle || m.officeSlidesTitle;

  const statusTone =
    editor.saveState === 'error'
      ? ('destructive' as const)
      : editor.saveState === 'dirty'
        ? ('default' as const)
        : ('muted' as const);

  const previewSection = (
    <ScrollView
      testID="slides-preview-pane"
      contentContainerStyle={{
        padding: theme.mobile.gutter,
        gap: theme.space['3'],
      }}
    >
      <SlidesSlidePreview
        testID="slides-editor-preview"
        slide={editor.selectedSlide}
        interactive
        emptyLabel={m.slidesPreviewEmpty}
        onOpenLink={onOpenLink}
        resolveImageSource={resolveImageSource}
      />

      <Section title={m.slidesNotes}>
        <Card testID="slides-editor-notes">
          <Text
            variant="body-sm"
            tone={trimmedNotes.length > 0 ? 'default' : 'muted'}
          >
            {trimmedNotes.length > 0 ? trimmedNotes : m.slidesNotesEmpty}
          </Text>
        </Card>
      </Section>
    </ScrollView>
  );

  const sourceSection = (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.sourceContainer,
        { padding: theme.mobile.gutter },
      ]}
    >
      <TextArea
        testID="slides-source-input"
        label={m.slidesSource}
        accessibilityLabel={m.slidesSource}
        placeholder={m.slidesSourcePlaceholder}
        value={editor.draftMarkdown}
        onChangeText={editor.handleSourceChange}
        editable={!editor.readOnly && !editor.saveLocked}
        minHeight={isWide ? 360 : 220}
      />
    </ScrollView>
  );

  return (
    <Screen
      title={screenTitle}
      onBack={onBack ? editor.handleBack : undefined}
      backLabel={m.navBack}
      headerRight={
        editor.canRenderDeck && !editor.unsupported ? (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            {editor.canRename ? (
              <IconButton
                testID="slides-rename-button"
                icon="pencil-outline"
                accessibilityLabel={m.officeRename}
                disabled={editor.saveLocked}
                onPress={editor.handleOpenRename}
              />
            ) : null}
            {editor.canPresent ? (
              <IconButton
                testID="slides-present-button"
                icon="play-outline"
                accessibilityLabel={m.slidesPresent}
                onPress={() => editor.setPresenting(true)}
              />
            ) : null}
            {editor.canSave ? (
              <Button
                testID="slides-save-button"
                label={m.officeSave}
                size="sm"
                variant={editor.isDirty ? 'primary' : 'outline'}
                loading={editor.saveLocked}
                disabled={!editor.isDirty || editor.saveLocked}
                onPress={editor.handleSave}
              />
            ) : null}
          </View>
        ) : null
      }
    >
      <ScreenStateGate
        status={editor.effectiveStatus}
        offline={offline}
        hasSavedContent={
          editor.effectiveStatus !== 'no-permission' &&
          editor.activeDeck !== null
        }
        errorBanner={errorBanner}
        emptyIcon="easel-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.slidesSlidesEmptyTitle,
          emptyDescription: m.slidesSlidesEmptyDescription,
          errorTitle: m.officeLoadErrorTitle,
          errorDescription: errorDescription ?? m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {editor.unsupported ? (
          <View style={styles.center}>
            <EmptyState
              testID="slides-editor-unsupported"
              icon="easel-outline"
              title={m.officeUnsupportedTitle}
              description={
                editor.activeDeck && editor.activeDeck.kind === 'slides'
                  ? m.officeUnsupportedDescription
                  : undefined
              }
            />
          </View>
        ) : (
          <View style={styles.flex}>
            <View
              testID="slides-status-bar"
              style={[
                styles.statusBar,
                {
                  paddingHorizontal: theme.mobile.gutter,
                  paddingVertical: theme.space['2'],
                  borderBottomColor: theme.colors.border,
                },
              ]}
            >
              {editor.readOnly ? (
                <Badge
                  testID="slides-readonly-badge"
                  label={m.officeReadOnly}
                  tone="neutral"
                />
              ) : (
                <Text
                  testID="slides-save-status"
                  variant="small"
                  tone={statusTone}
                  accessibilityLiveRegion="polite"
                >
                  {saveStateLabel(m, editor.saveState)}
                </Text>
              )}
              <Text testID="slides-count" variant="small" tone="muted">
                {formatMessage(
                  m.slidesCount,
                  { count: editor.slides.length },
                  locale
                )}
              </Text>
            </View>

            {editor.saveErrorMessage ? (
              <View
                style={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingTop: theme.space['2'],
                }}
              >
                <Banner
                  testID="slides-save-error-banner"
                  tone="error"
                  title={
                    editor.hasConflict
                      ? m.officeConflictTitle
                      : editor.saveErrorMessage
                  }
                  description={
                    editor.hasConflict ? editor.saveErrorMessage : undefined
                  }
                  actionLabel={
                    editor.hasConflict && onReloadLatest
                      ? m.officeConflictOpenLatest
                      : undefined
                  }
                  onAction={
                    editor.hasConflict && onReloadLatest
                      ? () => editor.setConflictOpen(true)
                      : undefined
                  }
                />
              </View>
            ) : null}

            {isWide ? (
              <View style={styles.wideRow}>
                <View
                  style={[
                    styles.wideStrip,
                    { borderRightColor: theme.colors.border },
                  ]}
                >
                  <SlidesSlideStrip
                    slides={editor.slides}
                    selectedIndex={editor.safeSelectedIndex}
                    onSelected={editor.handleSelectSlide}
                    axis="vertical"
                    locale={locale}
                    onAddSlide={
                      editor.readOnly ? undefined : editor.handleAddSlide
                    }
                    addDisabled={editor.saveLocked}
                  />
                </View>
                <View
                  style={[
                    styles.flex,
                    styles.columnDivider,
                    { borderRightColor: theme.colors.border },
                  ]}
                >
                  {sourceSection}
                </View>
                <View style={styles.flex}>{previewSection}</View>
              </View>
            ) : (
              <View style={styles.flex}>
                <View style={styles.horizontalStrip}>
                  <SlidesSlideStrip
                    slides={editor.slides}
                    selectedIndex={editor.safeSelectedIndex}
                    onSelected={editor.handleSelectSlide}
                    axis="horizontal"
                    locale={locale}
                    onAddSlide={
                      editor.readOnly ? undefined : editor.handleAddSlide
                    }
                    addDisabled={editor.saveLocked}
                  />
                </View>
                <View
                  style={{
                    paddingHorizontal: theme.mobile.gutter,
                    paddingBottom: theme.space['2'],
                  }}
                >
                  <Tabs<SlidesEditorPane>
                    testID="slides-pane-tabs"
                    value={editor.pane}
                    onChange={editor.setPane}
                    items={[
                      { key: 'edit', label: m.slidesEditTab },
                      { key: 'preview', label: m.slidesPreview },
                    ]}
                  />
                </View>
                <View
                  style={[
                    styles.flex,
                    styles.paneDivider,
                    { borderTopColor: theme.colors.border },
                  ]}
                >
                  {editor.pane === 'edit' ? sourceSection : previewSection}
                </View>
              </View>
            )}
          </View>
        )}
      </ScreenStateGate>

      {editor.effectiveStatus !== 'no-permission' ? (
        <>
          <SlidesPresenterOverlay
            scopeKey={scopeKey}
            deckId={editor.activeDeck?.id ?? ''}
            visible={editor.presenting && editor.canPresent}
            slides={editor.slides}
            initialIndex={editor.safeSelectedIndex}
            locale={locale}
            onExit={(lastIndex) => {
              editor.setPresenting(false);
              editor.setSelectedIndex(lastIndex);
            }}
            onOpenLink={onOpenLink}
            resolveImageSource={resolveImageSource}
          />

          <SlidesEditorDialogs
            locale={locale}
            conflictOpen={editor.conflictOpen && editor.canRenderDeck}
            conflictReloading={editor.reloadLocked}
            conflictError={editor.conflictError}
            onConfirmOpenLatest={editor.handleConfirmOpenLatest}
            onCancelConflict={() => {
              editor.setConflictError(null);
              editor.setConflictOpen(false);
            }}
            discardOpen={editor.discardOpen}
            onConfirmDiscard={() => {
              editor.setDiscardOpen(false);
              onBack?.();
            }}
            onCancelDiscard={() => editor.setDiscardOpen(false)}
            renameOpen={editor.renameOpen && editor.canRename}
            renameValue={editor.renameValue}
            renameValidationError={editor.renameValidationError}
            renameSubmitError={editor.renameSubmitError}
            renameSaving={editor.renameLocked}
            onChangeRenameValue={(text) => {
              editor.setRenameValue(text);
              if (editor.renameValidationError) {
                editor.setRenameValidationError(null);
              }
            }}
            onConfirmRename={editor.handleConfirmRename}
            onCancelRename={() => {
              editor.setRenameOpen(false);
              editor.setRenameValidationError(null);
              editor.setRenameSubmitError(null);
            }}
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  wideRow: {
    flex: 1,
    flexDirection: 'row',
  },
  wideStrip: {
    width: 200,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  columnDivider: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  horizontalStrip: {
    minHeight: 88,
  },
  paneDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sourceContainer: {
    flexGrow: 1,
  },
});
