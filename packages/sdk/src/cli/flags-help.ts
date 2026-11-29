export function flagsHelp() {
  return `ttr flags - platform admin control of runtime feature flag rules

  ttr flags list [KEY] [--scope platform|workspace|user] [--workspace ID | --user ID] [--env production|development] [--all] [--json]
  ttr flags get KEY [--workspace ID | --user ID] [--env ...] [--json]
  ttr flags set KEY --mode on|off|staff|rollout [--percent N] [--allow-workspaces a,b] [--allow-users a,b]
                [--workspace ID | --user ID] [--env production] --reason "<text>"
                [--expected-revision N] [--operation-id UUID] [--confirm KEY] [--dry-run] [--json]
  ttr flags unset KEY [--workspace ID | --user ID] [--env ...] --reason "<text>" --confirm KEY [--json]
  ttr flags audit [KEY] [--limit N] [--before ISO --before-id UUID] [--json]

The infrastructure API requires a Supabase user access token. Standard
\`ttr login\` sessions use a CLI app token, which this API cannot authenticate.
Use the Infrastructure Feature Flags page with a signed-in root member who
has view_infrastructure or manage_feature_flags. Writes require manage_feature_flags.

Production writes need --confirm KEY (or --dry-run to preview). Without
--expected-revision the CLI reads the current revision first, so a concurrent
change fails with exit code 2 instead of being overwritten. Retrying a write
with the same --operation-id is safe.

Exit codes: 0 ok, 1 usage or validation, 2 revision conflict (re-read, then
retry), 3 forbidden, 4 not found, 5 store unavailable, 6 rejected (operation id
reused for a different rule, or the subject is being erased). Rules take effect
within about a minute. A script should pass --expected-revision when it must
not overwrite a concurrent change.
`;
}
