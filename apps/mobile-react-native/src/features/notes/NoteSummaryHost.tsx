import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages } from '../../l10n';
import { Button, useTheme } from '../../ui';
import {
  NoteSummaryReviewSheet,
  type NoteSummaryReviewSheetProps,
} from './NoteSummaryReviewSheet';
import { buildNoteSummaryScopeId } from './summaryTypes';

export interface NoteSummaryHostProps extends Omit<
  NoteSummaryReviewSheetProps,
  'visible' | 'onClose'
> {
  children?: React.ReactNode;
}

/**
 * Matches Flutter `NotesLocalAiHost` (`lib/features/notes/ai/notes_local_ai_host.dart`):
 * renders the right-aligned "Summarize on device" trigger above the editor and
 * manages the review sheet lifecycle with strict locked-note and scope fences.
 */
export function NoteSummaryHost(props: NoteSummaryHostProps) {
  if (props.locked) {
    return props.children ? <>{props.children}</> : null;
  }

  return (
    <NoteSummaryHostInner
      key={buildNoteSummaryScopeId(props.scopeKey, props.noteId)}
      {...props}
    />
  );
}

function NoteSummaryHostInner({
  scopeKey,
  noteId,
  locked,
  archived = false,
  status = 'ready',
  canSummarize = false,
  locale = 'en',
  children,
  ...sheetProps
}: NoteSummaryHostProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [open, setOpen] = useState(false);

  const isNoPermission = !canSummarize || status === 'no-permission';
  const triggerDisabled =
    locked || archived || !noteId || isNoPermission || status === 'loading';

  useEffect(() => {
    if (locked || archived || !noteId || isNoPermission) {
      setOpen(false);
    }
  }, [archived, isNoPermission, locked, noteId]);

  if (isNoPermission) {
    return children ? <>{children}</> : null;
  }

  return (
    <View style={styles.root}>
      <View
        style={[
          styles.toolbar,
          {
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['2'],
          },
        ]}
      >
        <Button
          testID="note-summary-trigger"
          label={m.notesLocalAiTitle}
          icon="sparkles-outline"
          variant="ghost"
          size="sm"
          disabled={triggerDisabled}
          onPress={() => {
            if (!triggerDisabled) setOpen(true);
          }}
        />
      </View>

      {children ? <View style={styles.content}>{children}</View> : null}

      <NoteSummaryReviewSheet
        {...sheetProps}
        visible={open}
        scopeKey={scopeKey}
        noteId={noteId}
        locked={locked}
        archived={archived}
        status={status}
        canSummarize={canSummarize}
        locale={locale}
        onClose={() => setOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  toolbar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  content: {
    flex: 1,
  },
});
