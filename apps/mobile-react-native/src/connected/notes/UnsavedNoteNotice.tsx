import React from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { Workspace } from '../../logic/workspace';
import { Banner, useTheme } from '../../ui';
import { useDraftWorkspaces } from '../shell/DraftsContext';
import { workspaceLabel } from '../workspaceLabel';

/** Says in which workspace Notes still has text that was not saved. */
export function UnsavedNoteNotice({
  userId,
  workspaces,
  locale,
}: {
  readonly userId: string;
  readonly workspaces: readonly Workspace[];
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const waiting = useDraftWorkspaces(userId, 'notes');
  const names = workspaces
    .filter(({ id }) => waiting.includes(id))
    .map((workspace) => workspaceLabel(workspace, locale));
  if (names.length === 0) return null;
  return (
    <View
      style={{
        paddingHorizontal: theme.mobile.gutter,
        paddingTop: theme.space['3'],
      }}
    >
      <Banner
        testID="unsaved-note"
        tone="info"
        title={formatMessage(getMessages(locale).noteWaiting, {
          workspaces: names.join(', '),
        })}
      />
    </View>
  );
}
