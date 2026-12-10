export function qaHelp(action?: string) {
  const usage: Record<string, string> = {
    create:
      'ttr qa users create --count N [--tier free|plus|pro] [--staff] [--workspace]\n    (--purpose <slug> --ttl <15m..72h> | --run <id>) [--display-name <name>] [--password-store keychain|file] [--once] [--json]',
    'grant-upskii-class':
      'ttr qa users grant-upskii-class <host-id> --upskii-user-id <teacher-id> --class-id <class-id> --link-id <link-id> --operation-id <uuid> [--json]',
    'grant-workspace-admin':
      'ttr qa users grant-workspace-admin <user-id> --workspace <ws-id> [--ttl <1m..4h>] [--json]',
    'revoke-workspace-admin':
      'ttr qa users revoke-workspace-admin <user-id> [--workspace <ws-id>] [--json]',
    'list-workspace-admin':
      'ttr qa users list-workspace-admin <user-id> [--include-revoked] [--json]',
    list: 'ttr qa users list [--run <id>] [--include-deleted] [--json]',
    session:
      'ttr qa users session <user-id> [--origin <https-url>] [--format storage-state|tokens] [--out <path>] [--once] [--json]',
    delete: 'ttr qa users delete <user-id> [--json]',
    cleanup: 'ttr qa users cleanup (--run <id> | --expired) [--json]',
  };
  const lines =
    action && usage[action]
      ? [`  ${usage[action]}`]
      : Object.values(usage).map((line) => `  ${line}`);
  return `QA test users (root permission manage_qa_test_users)

  ttr qa account issue --product <tuturuuu|meet> --role member [--ttl 2h] [--workspace qa] [--display-name <name>] [--json]
  ttr qa session --product tuturuuu --role member --out <storageState.json> [--display-name <name>] [--json]
  ttr qa session --product meet [--role <member|admin>] [--ttl 60m] [--run <id>] [--fresh] [--exec "<cmd>"] --out <storageState.json> [--display-name <name>] [--json]
  ttr qa session --product meet --guest-verified --meeting <meeting-id> [--ttl 60m] [--run <id>] [--fresh] [--exec "<cmd>"] --out <storageState.json> [--display-name <name>] [--json]
  ttr qa upskii --help
  ttr qa account issue --product upskii --role <teacher|student> [--json]
  ttr qa session --product upskii --role <teacher|student> --out <storageState.json> [--json]
  ttr qa list [--product <tuturuuu|meet>] [--json]
  ttr qa list --product upskii [--run <label>] [--state active|expired] [--json]
  ttr qa cleanup --product upskii [--run <label>] [--yes] [--json]
  ttr qa cleanup [--product <tuturuuu|meet>] [--run <id>] [--meeting <meeting-id>] [--json]

${lines.join('\n')}

Accounts carry an immutable QA marker, reserved qa+<run>-<n> addresses and a run
expiry (default cleanup deletes them automatically). --staff uses @tuturuuu.com
(max 5 per run); participants use @tutur3u.com. --workspace adds the run to a
shared [QA] workspace owned by the run's first account. Passwords go only to the
macOS Keychain (service tuturuuu-qa) or 0600 files under ~/.tuturuuu/qa;
sessions are written as 0600 Playwright storage state. Secrets never print.
Cleanup reports workspaceDeleted true only once a read-back shows the run
workspace gone; a pending or async delete reads as false (NOT confirmed deleted).
`;
}
