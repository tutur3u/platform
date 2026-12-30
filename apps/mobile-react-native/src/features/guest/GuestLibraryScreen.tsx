import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  Dialog,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  Screen,
  SearchField,
  Text,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  GuestLibraryEditorSheet,
  type LibraryDraftValues,
} from './GuestLibraryEditorSheet';
import type {
  GuestLibraryKind,
  GuestLibraryRecord,
  GuestLibrarySavePayload,
} from './types';

export interface GuestLibraryScreenProps {
  /** Scope key; changing it clears search, open sheet, and draft state. */
  scopeKey: string;
  kind: GuestLibraryKind;
  items: readonly GuestLibraryRecord[];
  locale?: Locale;
  onSaveItem: (payload: GuestLibrarySavePayload) => void | Promise<void>;
  onToggleDone?: (itemId: string) => void | Promise<void>;
  onDeleteItem?: (itemId: string) => void | Promise<void>;
  onBack?: () => void;
}

const EMPTY_LIBRARY_DRAFT: LibraryDraftValues = {
  title: '',
  group: '',
  body: '',
};

export function GuestLibraryScreen(props: GuestLibraryScreenProps) {
  return (
    <GuestLibraryScreenInner
      key={`${props.scopeKey}:${props.kind}`}
      {...props}
    />
  );
}

function GuestLibraryScreenInner({
  scopeKey,
  kind,
  items,
  locale = 'en',
  onSaveItem,
  onToggleDone,
  onDeleteItem,
  onBack,
}: GuestLibraryScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [searchQuery, setSearchQuery] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editorSession, setEditorSession] = useState(0);
  const [editing, setEditing] = useState<GuestLibraryRecord | null>(null);
  const [deleting, setDeleting] = useState<GuestLibraryRecord | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const sourceDraft = useMemo<LibraryDraftValues>(
    () => ({
      title: editing?.title ?? '',
      group: editing?.group ?? '',
      body: editing?.body ?? '',
    }),
    [editing]
  );

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: sheetOpen,
    identity: `${scopeKey}:${kind}:${editing?.id ?? 'new'}:${editorSession}`,
  });
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  const saveLock = useSubmitLock();

  const titles: Record<GuestLibraryKind, string> = {
    chat: m.guestDrafts,
    drive: m.guestTextFiles,
    cms: m.guestArticles,
    education: m.guestLessons,
    meet: m.guestMeetings,
  };

  const filtered = useMemo(() => {
    if (searchQuery.trim().length === 0) return items;
    return items.filter((item) =>
      matchesSearchQuery(
        `${item.title} ${item.group} ${item.body}`,
        searchQuery
      )
    );
  }, [items, searchQuery]);

  const doneCount = items.filter((item) => item.done).length;

  const openEditorForNew = () => {
    if (saveLock.isLocked) return;
    setEditing(null);
    setTitleError(null);
    setBodyError(null);
    setSaveError(null);
    draft.reset(EMPTY_LIBRARY_DRAFT);
    setEditorSession((prev) => prev + 1);
    setSheetOpen(true);
  };

  const openEditorForItem = (item: GuestLibraryRecord) => {
    if (saveLock.isLocked) return;
    setEditing(item);
    setTitleError(null);
    setBodyError(null);
    setSaveError(null);
    draft.reset({
      title: item.title,
      group: item.group,
      body: item.body,
    });
    setEditorSession((prev) => prev + 1);
    setSheetOpen(true);
  };

  const handleSave = () => {
    const submitted = latestRef.current;
    const trimmedTitle = submitted.title.trim();
    const missingBody = kind === 'chat' && submitted.body.trim().length === 0;
    setTitleError(trimmedTitle.length === 0 ? m.commonRequired : null);
    setBodyError(missingBody ? m.commonRequired : null);
    if (trimmedTitle.length === 0 || missingBody) return;

    setSaveError(null);
    saveLock.run(async () => {
      try {
        await onSaveItem({
          id: editing?.id,
          kind,
          title: trimmedTitle,
          group: kind === 'chat' ? '' : submitted.group.trim(),
          body: submitted.body,
          done: editing?.done,
          extraFields: editing?.extraFields,
        });
        if (mountedRef.current && latestRef.current === submitted) {
          draft.reset(EMPTY_LIBRARY_DRAFT);
          setEditing(null);
          setSearchQuery('');
          setSheetOpen(false);
        }
      } catch {
        if (mountedRef.current) {
          setSaveError(m.guestStorageError);
        }
      }
    });
  };

  return (
    <Screen title={titles[kind]} onBack={onBack} backLabel={m.navBack}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['3'],
          gap: theme.space['3'],
        }}
      >
        {listError ? (
          <Banner testID="guest-library-error" title={listError} tone="error" />
        ) : null}

        {kind === 'education' && items.length > 0 ? (
          <Card testID="guest-library-progress">
            <View style={styles.rowBetween}>
              <Text variant="ui-sm">{m.educationTitle}</Text>
              <Badge label={`${doneCount} / ${items.length}`} tone="green" />
            </View>
          </Card>
        ) : null}

        <Button
          testID="guest-library-create"
          label={m.commonCreate}
          variant="primary"
          disabled={saveLock.isLocked}
          onPress={openEditorForNew}
          fullWidth
        />

        {items.length > 0 ? (
          <SearchField
            testID="guest-library-search"
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={m.commonSearch}
            clearLabel={m.commonClearSearch}
          />
        ) : null}

        {filtered.length === 0 ? (
          <EmptyState
            icon="document-text-outline"
            title={items.length > 0 ? m.commonNoSearchResults : titles[kind]}
          />
        ) : (
          filtered.map((item) => (
            <Card
              key={item.id}
              testID={`guest-library-row-${item.id}`}
              disabled={saveLock.isLocked}
              onPress={() => openEditorForItem(item)}
            >
              <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                {kind === 'education' && onToggleDone ? (
                  <Checkbox
                    testID={`guest-library-done-${item.id}`}
                    checked={Boolean(item.done)}
                    disabled={saveLock.isLocked}
                    accessibilityLabel={item.title}
                    onChange={() => {
                      setListError(null);
                      saveLock.run(async () => {
                        try {
                          await onToggleDone(item.id);
                        } catch {
                          if (mountedRef.current) {
                            setListError(m.guestStorageError);
                          }
                        }
                      });
                    }}
                  />
                ) : null}
                <View style={styles.flex}>
                  <Text variant="ui-sm" numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text variant="small" tone="muted" numberOfLines={2}>
                    {[item.group || null, item.updatedAtLabel]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                {onDeleteItem ? (
                  <IconButton
                    testID={`guest-library-delete-${item.id}`}
                    icon="trash-outline"
                    variant="ghost"
                    accessibilityLabel={m.commonDelete}
                    disabled={saveLock.isLocked}
                    onPress={() => {
                      setDeleteError(null);
                      setDeleting(item);
                    }}
                  />
                ) : null}
              </View>
            </Card>
          ))
        )}
      </ScrollView>

      <GuestLibraryEditorSheet
        visible={sheetOpen}
        isEditing={editing !== null}
        kind={kind}
        locale={locale}
        values={draft.values}
        titleError={titleError}
        bodyError={bodyError}
        saveError={saveError}
        saving={saveLock.isLocked}
        onUpdateField={draft.updateField}
        onClearTitleError={() => setTitleError(null)}
        onClearBodyError={() => setBodyError(null)}
        onSave={handleSave}
        onClose={() => {
          if (saveLock.isLocked) return;
          if (draft.isDirty) {
            setConfirmDiscardOpen(true);
            return;
          }
          setSheetOpen(false);
        }}
      />

      <Dialog
        visible={deleting !== null}
        title={m.guestDelete}
        description={deleting?.title}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={saveLock.isLocked}
        onConfirm={() => {
          if (!deleting || !onDeleteItem) return;
          const id = deleting.id;
          setDeleteError(null);
          saveLock.run(async () => {
            try {
              await onDeleteItem(id);
              if (mountedRef.current) {
                setDeleting(null);
              }
            } catch {
              if (mountedRef.current) {
                setDeleteError(m.guestStorageError);
              }
            }
          });
        }}
        onCancel={() => {
          if (!saveLock.isLocked) {
            setDeleteError(null);
            setDeleting(null);
          }
        }}
        testID="guest-library-delete-dialog"
      >
        {deleteError ? (
          <Banner
            testID="guest-library-delete-error"
            title={deleteError}
            tone="error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.guestDiscard}
        description={draft.values.title.trim() || titles[kind]}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          draft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          setSheetOpen(false);
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="guest-library-discard-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
