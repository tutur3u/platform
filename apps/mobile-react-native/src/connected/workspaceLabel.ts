import { getMessages, type Locale } from '../l10n';
import { getWorkspacePickerLabel, type Workspace } from '../logic/workspace';

export function workspaceLabel(workspace: Workspace, locale: Locale): string {
  const label = getWorkspacePickerLabel(workspace);
  return label.kind === 'key' ? getMessages(locale)[label.key] : label.text;
}
