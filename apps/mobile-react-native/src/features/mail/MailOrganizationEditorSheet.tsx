import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Sheet,
  Switch,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  MAIL_ORG_MAX_AI_INSTRUCTIONS,
  MAIL_ORG_MAX_DESCRIPTION,
  MAIL_ORG_MAX_NAME,
  resolveActionErrorMessage,
} from './organizeHelpers';
import type {
  MailFolderRecord,
  MailFolderSavePayload,
  MailLabelRecord,
  MailLabelSavePayload,
} from './organizeTypes';

interface OrganizationDraft {
  name: string;
  description: string;
  aiInstructions: string;
  aiEnabled: boolean;
  aiAutoApply: boolean;
}

type DraftFieldKey = keyof OrganizationDraft;

function orgDraftEquals(a: OrganizationDraft, b: OrganizationDraft): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.aiInstructions === b.aiInstructions &&
    a.aiEnabled === b.aiEnabled &&
    a.aiAutoApply === b.aiAutoApply
  );
}

interface MailOrganizationEditorCommonProps {
  /** Account + workspace scope key; changing it resets state and drops late saves. */
  scopeKey: string;
  /** Mailbox identifier; changing it resets state and drops late saves. */
  mailboxId: string;
  visible: boolean;
  /** Preserves the editing record id if a parent reload momentarily passes item={null}. */
  editingItemId?: string | null;
  locale?: Locale;
  canManage: boolean;
  readOnlySnapshot?: boolean;
  saving?: boolean;
  onClose: () => void;
}

export type MailOrganizationEditorSheetProps =
  | (MailOrganizationEditorCommonProps & {
      kind: 'labels';
      item: MailLabelRecord | null;
      onSave: (payload: MailLabelSavePayload) => void | Promise<void>;
    })
  | (MailOrganizationEditorCommonProps & {
      kind: 'folders';
      item: MailFolderRecord | null;
      onSave: (payload: MailFolderSavePayload) => void | Promise<void>;
    });

export function MailOrganizationEditorSheet(
  props: MailOrganizationEditorSheetProps
) {
  const {
    scopeKey,
    mailboxId,
    visible,
    editingItemId = null,
    locale = 'en',
    canManage,
    readOnlySnapshot = false,
    saving = false,
    onClose,
    kind,
    item,
  } = props;

  const theme = useTheme();
  const m = getMessages(locale);

  const labelItem = kind === 'labels' ? item : null;
  const resolvedEditId = editingItemId ?? item?.id ?? null;
  const isEditing = resolvedEditId !== null;
  const canEdit = canManage && !readOnlySnapshot;

  const sourceDraft = useMemo<OrganizationDraft>(
    () => ({
      name: item?.name ?? '',
      description: labelItem?.description ?? '',
      aiInstructions: labelItem?.aiInstructions ?? '',
      aiEnabled: labelItem?.aiEnabled ?? false,
      aiAutoApply:
        (labelItem?.aiEnabled ?? false) && (labelItem?.aiAutoApply ?? false),
    }),
    [
      item?.name,
      labelItem?.aiAutoApply,
      labelItem?.aiEnabled,
      labelItem?.aiInstructions,
      labelItem?.description,
    ]
  );

  const scopeIdentity = `${scopeKey}:${mailboxId}:${kind}`;
  const identity = `${scopeIdentity}:${visible ? (resolvedEditId ?? 'new') : 'closed'}`;
  const hasRecordData = !isEditing || item !== null;

  const draft = useHydratedDraft<OrganizationDraft>({
    source: sourceDraft,
    ready: visible && hasRecordData,
    identity,
  });

  const touchedFieldsRef = useRef<Set<DraftFieldKey>>(new Set());
  const prevIdentityRef = useRef(identity);
  const prevScopeRef = useRef(scopeIdentity);
  const prevVisibleRef = useRef(visible);
  const activeIdentityRef = useRef(identity);
  activeIdentityRef.current = identity;
  const latestDraftRef = useRef(draft.values);
  latestDraftRef.current = draft.values;
  const baselineDraftRef = useRef<OrganizationDraft>(sourceDraft);

  const [nameError, setNameError] = useState<string | undefined>();
  const [descriptionError, setDescriptionError] = useState<
    string | undefined
  >();
  const [instructionsError, setInstructionsError] = useState<
    string | undefined
  >();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const wasVisible = prevVisibleRef.current;
  useEffect(() => {
    prevVisibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    if (prevScopeRef.current !== scopeIdentity) {
      prevScopeRef.current = scopeIdentity;
      touchedFieldsRef.current.clear();
      setNameError(undefined);
      setDescriptionError(undefined);
      setInstructionsError(undefined);
      setSaveError(null);
      setConfirmDiscardOpen(false);
      if (wasVisible && visible) {
        onClose();
      }
    }
  }, [onClose, scopeIdentity, visible, wasVisible]);

  useEffect(() => {
    if (prevIdentityRef.current !== identity) {
      prevIdentityRef.current = identity;
      touchedFieldsRef.current.clear();
      setNameError(undefined);
      setDescriptionError(undefined);
      setInstructionsError(undefined);
      setSaveError(null);
      setConfirmDiscardOpen(false);
      if (hasRecordData) {
        baselineDraftRef.current = sourceDraft;
      }
      return;
    }
    if (!visible || !hasRecordData) return;
    baselineDraftRef.current = sourceDraft;
    // Fresh data arrived for the same record: update untouched fields, keep touched ones.
    draft.setValues((prev) => {
      const touched = touchedFieldsRef.current;
      const next: OrganizationDraft = {
        name: touched.has('name') ? prev.name : sourceDraft.name,
        description: touched.has('description')
          ? prev.description
          : sourceDraft.description,
        aiInstructions: touched.has('aiInstructions')
          ? prev.aiInstructions
          : sourceDraft.aiInstructions,
        aiEnabled: touched.has('aiEnabled')
          ? prev.aiEnabled
          : sourceDraft.aiEnabled,
        aiAutoApply: touched.has('aiAutoApply')
          ? prev.aiAutoApply
          : sourceDraft.aiAutoApply,
      };
      if (orgDraftEquals(next, prev)) {
        return prev;
      }
      return next;
    });
  }, [draft.setValues, hasRecordData, identity, sourceDraft, visible]);

  const hasUnsavedChanges = useMemo(() => {
    const touched = touchedFieldsRef.current;
    if (touched.size === 0) return false;
    const baseline = baselineDraftRef.current;
    const keys: DraftFieldKey[] =
      kind === 'labels'
        ? ['name', 'description', 'aiInstructions', 'aiEnabled', 'aiAutoApply']
        : ['name'];
    return keys.some(
      (key) => touched.has(key) && !Object.is(draft.values[key], baseline[key])
    );
  }, [draft.values, kind]);

  const saveLock = useSubmitLock({
    locked: saving,
  });

  const editable = canEdit;

  const markField = useCallback(
    <K extends DraftFieldKey>(key: K, value: OrganizationDraft[K]) => {
      touchedFieldsRef.current.add(key);
      if (key === 'name') setNameError(undefined);
      if (key === 'description') setDescriptionError(undefined);
      if (key === 'aiInstructions') setInstructionsError(undefined);
      setSaveError(null);
      setConfirmDiscardOpen(false);
      draft.updateField(key, value);
    },
    [draft]
  );

  const handleToggleSmartLabels = useCallback(
    (enabled: boolean) => {
      touchedFieldsRef.current.add('aiEnabled');
      if (!enabled) {
        touchedFieldsRef.current.add('aiAutoApply');
      }
      setSaveError(null);
      setConfirmDiscardOpen(false);
      draft.setValues((prev) => ({
        ...prev,
        aiEnabled: enabled,
        aiAutoApply: enabled ? prev.aiAutoApply : false,
      }));
    },
    [draft]
  );

  const handleRequestClose = useCallback(() => {
    if (saveLock.isLocked) return;
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [hasUnsavedChanges, onClose, saveLock.isLocked]);

  const handleConfirmDiscard = useCallback(() => {
    setConfirmDiscardOpen(false);
    touchedFieldsRef.current.clear();
    setNameError(undefined);
    setDescriptionError(undefined);
    setInstructionsError(undefined);
    setSaveError(null);
    onClose();
  }, [onClose]);

  const handleSave = useCallback(() => {
    if (!canEdit || saveLock.isLocked) return;
    const submitted = latestDraftRef.current;
    const trimmedName = submitted.name.trim();
    const trimmedDescription = submitted.description.trim();
    const trimmedInstructions = submitted.aiInstructions.trim();

    let nextNameError: string | undefined;
    if (trimmedName.length === 0) {
      nextNameError = m.commonRequired;
    } else if (trimmedName.length > MAIL_ORG_MAX_NAME) {
      nextNameError = formatMessage(
        m.mailFieldMaxLength,
        { max: MAIL_ORG_MAX_NAME },
        locale
      );
    }

    const nextDescriptionError =
      kind === 'labels' && trimmedDescription.length > MAIL_ORG_MAX_DESCRIPTION
        ? formatMessage(
            m.mailFieldMaxLength,
            { max: MAIL_ORG_MAX_DESCRIPTION },
            locale
          )
        : undefined;

    const nextInstructionsError =
      kind === 'labels' &&
      trimmedInstructions.length > MAIL_ORG_MAX_AI_INSTRUCTIONS
        ? formatMessage(
            m.mailFieldMaxLength,
            { max: MAIL_ORG_MAX_AI_INSTRUCTIONS },
            locale
          )
        : undefined;

    setNameError(nextNameError);
    setDescriptionError(nextDescriptionError);
    setInstructionsError(nextInstructionsError);
    if (nextNameError || nextDescriptionError || nextInstructionsError) {
      return;
    }

    setSaveError(null);
    setConfirmDiscardOpen(false);

    const submitIdentity = activeIdentityRef.current;
    const touched = new Set(touchedFieldsRef.current);
    const baseline = baselineDraftRef.current;

    saveLock.run(async () => {
      try {
        if (props.kind === 'labels') {
          if (isEditing && resolvedEditId) {
            const payload: MailLabelSavePayload = { id: resolvedEditId };
            if (touched.has('name') && trimmedName !== baseline.name.trim()) {
              payload.name = trimmedName;
            }
            if (
              touched.has('description') &&
              trimmedDescription !== baseline.description.trim()
            ) {
              payload.description = trimmedDescription;
            }
            if (
              touched.has('aiInstructions') &&
              trimmedInstructions !== baseline.aiInstructions.trim()
            ) {
              payload.aiInstructions = trimmedInstructions;
            }
            const nextAutoApply = submitted.aiEnabled && submitted.aiAutoApply;
            if (
              (touched.has('aiEnabled') &&
                submitted.aiEnabled !== baseline.aiEnabled) ||
              (touched.has('aiAutoApply') &&
                nextAutoApply !== baseline.aiAutoApply)
            ) {
              payload.aiEnabled = submitted.aiEnabled;
              payload.aiAutoApply = nextAutoApply;
            }
            if (Object.keys(payload).length > 1) {
              await props.onSave(payload);
            }
          } else {
            const payload: MailLabelSavePayload = {
              name: trimmedName,
              description: trimmedDescription,
              aiInstructions: trimmedInstructions,
              aiEnabled: submitted.aiEnabled,
              aiAutoApply: submitted.aiEnabled && submitted.aiAutoApply,
            };
            await props.onSave(payload);
          }
        } else if (isEditing && resolvedEditId) {
          const payload: MailFolderSavePayload = { id: resolvedEditId };
          if (touched.has('name') && trimmedName !== baseline.name.trim()) {
            payload.name = trimmedName;
          }
          if (Object.keys(payload).length > 1) {
            await props.onSave(payload);
          }
        } else {
          const payload: MailFolderSavePayload = {
            name: trimmedName,
          };
          await props.onSave(payload);
        }

        if (activeIdentityRef.current !== submitIdentity) return;
        setSaveError(null);
        if (orgDraftEquals(latestDraftRef.current, submitted)) {
          touchedFieldsRef.current.clear();
          baselineDraftRef.current = submitted;
          onClose();
        }
      } catch (error: unknown) {
        if (activeIdentityRef.current !== submitIdentity) return;
        setSaveError(
          resolveActionErrorMessage(error, m.commonSomethingWentWrong)
        );
      }
    });
  }, [
    canEdit,
    isEditing,
    kind,
    locale,
    m.commonRequired,
    m.commonSomethingWentWrong,
    m.mailFieldMaxLength,
    onClose,
    props,
    resolvedEditId,
    saveLock,
  ]);

  const sheetTitle = kind === 'labels' ? m.mailLabels : m.mailFolders;

  return (
    <Sheet
      visible={visible && canEdit}
      onClose={handleRequestClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      dismissDisabled={saveLock.isLocked}
      testID={`mail-org-editor-sheet-${kind}`}
      footer={
        confirmDiscardOpen ? (
          <Card testID="mail-org-discard-confirm">
            <View style={{ gap: theme.space['2'] }}>
              <Text variant="ui">{m.officeDiscardTitle}</Text>
              <Text variant="body-sm" tone="muted">
                {m.officeDiscardMessage}
              </Text>
              <View style={[styles.actions, { gap: theme.space['2'] }]}>
                <Button
                  testID="mail-org-discard-cancel"
                  label={m.commonCancel}
                  variant="outline"
                  onPress={() => setConfirmDiscardOpen(false)}
                  style={styles.actionButton}
                />
                <Button
                  testID="mail-org-discard-confirm-button"
                  label={m.officeDiscard}
                  variant="destructive"
                  onPress={handleConfirmDiscard}
                  style={styles.actionButton}
                />
              </View>
            </View>
          </Card>
        ) : (
          <View style={[styles.actions, { gap: theme.space['2'] }]}>
            <Button
              testID="mail-org-cancel"
              label={m.commonCancel}
              variant="outline"
              disabled={saveLock.isLocked}
              onPress={handleRequestClose}
              style={styles.actionButton}
            />
            <Button
              testID="mail-org-save"
              label={m.commonSave}
              variant="primary"
              loading={saveLock.isLocked}
              disabled={!canEdit || saveLock.isLocked}
              onPress={handleSave}
              style={styles.actionButton}
            />
          </View>
        )
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        {saveError ? (
          <Banner testID="mail-org-save-error" tone="error" title={saveError} />
        ) : null}

        <TextField
          testID="mail-org-name-input"
          label={m.mailName}
          placeholder={m.inputPlaceholderMailName}
          value={draft.values.name}
          onChangeText={(next) => markField('name', next)}
          errorText={nameError}
          editable={editable}
          returnKeyType="done"
        />

        {kind === 'labels' ? (
          <>
            <TextField
              testID="mail-org-description-input"
              label={m.mailDescription}
              placeholder={m.inputPlaceholderMailDescription}
              value={draft.values.description}
              onChangeText={(next) => markField('description', next)}
              errorText={descriptionError}
              editable={editable}
              returnKeyType="done"
            />

            <TextArea
              testID="mail-org-instructions-input"
              label={m.mailAiInstructions}
              placeholder={m.inputPlaceholderMailLabelInstructions}
              value={draft.values.aiInstructions}
              onChangeText={(next) => markField('aiInstructions', next)}
              errorText={instructionsError}
              editable={editable}
              minHeight={96}
            />

            <Switch
              testID="mail-org-smart-labels-switch"
              label={m.mailSmartLabels}
              value={draft.values.aiEnabled}
              onValueChange={handleToggleSmartLabels}
              disabled={!editable}
            />

            <Switch
              testID="mail-org-auto-apply-switch"
              label={m.mailAutoApply}
              value={draft.values.aiAutoApply}
              onValueChange={(next) => markField('aiAutoApply', next)}
              disabled={!editable || !draft.values.aiEnabled}
            />
          </>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    flex: 1,
  },
});
