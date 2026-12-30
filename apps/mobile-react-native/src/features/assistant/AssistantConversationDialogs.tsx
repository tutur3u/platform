import React from 'react';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Dialog } from '../../ui';
import type { SafeToolLink } from './toolUrl';

export interface AssistantConversationDialogsProps {
  locale: Locale;
  isNoPermission: boolean;
  pendingToolLink: SafeToolLink | null;
  confirmDiscardBack: boolean;
  confirmDiscardReport: boolean;
  onConfirmToolLink: () => void;
  onCancelToolLink: () => void;
  onConfirmDiscardBack: () => void;
  onCancelDiscardBack: () => void;
  onConfirmDiscardReport: () => void;
  onCancelDiscardReport: () => void;
}

export function AssistantConversationDialogs({
  locale,
  isNoPermission,
  pendingToolLink,
  confirmDiscardBack,
  confirmDiscardReport,
  onConfirmToolLink,
  onCancelToolLink,
  onConfirmDiscardBack,
  onCancelDiscardBack,
  onConfirmDiscardReport,
  onCancelDiscardReport,
}: AssistantConversationDialogsProps) {
  const m = getMessages(locale);

  return (
    <>
      <Dialog
        visible={!isNoPermission && pendingToolLink !== null}
        title={m.assistantToolLinkConfirmTitle}
        description={
          pendingToolLink
            ? formatMessage(
                m.assistantToolLinkConfirmDescription,
                { host: pendingToolLink.host },
                locale
              )
            : undefined
        }
        confirmLabel={m.commonOpen}
        cancelLabel={m.commonCancel}
        onConfirm={onConfirmToolLink}
        onCancel={onCancelToolLink}
        testID="assistant-tool-link-dialog"
      />

      <Dialog
        visible={confirmDiscardBack}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={onConfirmDiscardBack}
        onCancel={onCancelDiscardBack}
        testID="assistant-discard-dialog"
      />

      <Dialog
        visible={confirmDiscardReport}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={onConfirmDiscardReport}
        onCancel={onCancelDiscardReport}
        testID="assistant-report-discard-dialog"
      />
    </>
  );
}
