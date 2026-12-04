/**
 * UI controls mirror the authorized room role; the API remains authoritative.
 * A meeting passes `runAllowed` because Run is granted separately from edit.
 */
export function workbenchPermissions(
  role: string | undefined,
  status: string,
  hasExecutionAdapter: boolean,
  runAllowed?: boolean
) {
  return {
    owner: role === 'owner',
    canExecute:
      runAllowed === undefined
        ? role === 'owner' || (hasExecutionAdapter && role === 'editor')
        : hasExecutionAdapter && runAllowed,
    editable: status === 'open' && (role === 'owner' || role === 'editor'),
  };
}
