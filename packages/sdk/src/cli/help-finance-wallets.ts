import type { HelpTopic } from './help-format';

export const financeWalletsHelp: HelpTopic = {
  description:
    'List shows active wallets by default. Archived wallets keep their history and still count toward balance totals, but are no longer offered for new transactions. A balance shows as hidden, and stays out of the totals, when the wallet has confidential amounts you may not see. The Finance server refuses to archive the workspace default wallet once its next release is live; until then, choose another default wallet first.',
  examples: [
    'ttr finance wallets',
    'ttr finance wallets --include-archived',
    'ttr finance wallets --archived-only --json',
    'ttr finance wallets get <wallet-id>',
    'ttr finance wallets balance <wallet-id>',
    'ttr finance wallets balance --all',
    'ttr finance wallets create "Cash" --currency VND --balance 0 --type STANDARD',
    'ttr finance wallets update <wallet-id> --name "Operating Cash"',
    'ttr finance wallets archive <wallet-id> --yes',
    'ttr finance wallets unarchive <wallet-id>',
  ],
  options: [
    '--name <name>               wallet name; positional text is also accepted',
    '--currency <code>           currency code',
    '--balance <number>          wallet balance',
    '--type <STANDARD|CREDIT>    wallet type',
    '--description <text>        wallet description',
    '--report-opt-in <boolean>   include in reports',
    '--limit <number>            credit limit',
    '--statement-date <number>   credit statement day',
    '--payment-date <number>     credit payment day',
    '--all                       show balance for all accessible wallets',
    '--include-archived          list archived wallets too',
    '--archived-only             list only archived wallets',
    '--yes                       archive a wallet that still has a balance without asking',
    '--page <n>, --page-size <n> paginate list output',
    '--json-payload <json>       explicit payload override',
    '--json                      print machine-readable JSON',
  ],
  usage:
    'ttr finance wallets [list|get|balance|create|update|delete|archive|unarchive] [id]',
};
