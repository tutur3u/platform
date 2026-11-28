import { asRecord, asTerminalString, color } from './render-format';

export function renderWhoami(data: unknown, json = false) {
  if (json) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }

  const record = asRecord(data);
  const mfa = asRecord(record.mfa);
  const mfaStatus =
    typeof mfa.ageSeconds === 'number'
      ? `verified ${Math.floor(mfa.ageSeconds / 60)} min ago, ${mfa.writeSecondsRemaining} s remaining for writes`
      : 'no verification recorded';
  const user = asRecord(record.user);
  const currentWorkspace = asRecord(record.currentWorkspace);
  const defaultWorkspace = asRecord(record.defaultWorkspace);
  const userEmail = asTerminalString(user.email, 'unknown');
  const currentWorkspaceId = asTerminalString(currentWorkspace.id);
  const defaultWorkspaceId = asTerminalString(defaultWorkspace.id);

  process.stdout.write(
    `${[
      color.bold(color.cyan('Tuturuuu CLI')),
      `Status: ${
        record.loggedIn
          ? color.green('logged in')
          : color.yellow('not logged in')
      }`,
      `User: ${color.bold(asTerminalString(user.display_name, userEmail))}`,
      `Email: ${color.cyan(userEmail)}`,
      `User ID: ${color.dim(asTerminalString(user.id, 'unknown'))}`,
      `Base URL: ${color.cyan(asTerminalString(record.baseUrl))}`,
      `Config: ${color.dim(asTerminalString(record.configPath))}`,
      `Current workspace: ${color.bold(asTerminalString(currentWorkspace.name, 'none'))}${currentWorkspace.id ? color.dim(` (${currentWorkspaceId})`) : ''}`,
      `Current board: ${color.dim(asTerminalString(record.currentBoardId, 'none'))}`,
      `Current list: ${color.dim(asTerminalString(record.currentListId, 'none'))}`,
      `Current task: ${color.dim(asTerminalString(record.currentTaskId, 'none'))}`,
      `Current label: ${color.dim(asTerminalString(record.currentLabelId, 'none'))}`,
      `Current project: ${color.dim(asTerminalString(record.currentProjectId, 'none'))}`,
      `Default workspace: ${color.bold(asTerminalString(defaultWorkspace.name, 'none'))}${defaultWorkspace.id ? color.dim(` (${defaultWorkspaceId})`) : ''}`,
      `Session: ${color.magenta(asTerminalString(record.session, 'none'))}`,
      ...(record.loggedIn ? [`MFA: ${mfaStatus}`] : []),
    ].join('\n')}\n`
  );
}
