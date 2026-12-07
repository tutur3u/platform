import type { HelpTopic } from './help-format';

export const mailHelp: HelpTopic = {
  commands: [
    'admin inspect <address>',
    'admin grant <address> --member <user> [--ensure-owner] [--apply]',
    'admin redeliver <address> [--apply --expect <n>] [--limit <n>]',
  ],
  description:
    'Inspect managed @tuturuuu.com routing and mailbox access as verified platform staff.',
  options: [
    '--member <user>  Auth UUID or exact login email',
    '--ensure-owner   ensure the verified account owns its matching personal address',
    '--apply          commit the operation (default: dry-run)',
    '--expect <n>     redeliver --apply: the actionable count from the dry run',
    '--limit <n>      redeliver: messages examined per run (1-100, default 50)',
  ],
  usage: 'ttr mail admin <inspect|grant|redeliver> <address> [options]',
};
