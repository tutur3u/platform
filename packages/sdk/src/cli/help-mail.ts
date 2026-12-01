import type { HelpTopic } from './help-format';

export const mailHelp: HelpTopic = {
  commands: [
    'admin inspect <address>',
    'admin grant <address> --member <user> [--ensure-owner] [--apply]',
  ],
  description:
    'Inspect managed @tuturuuu.com routing and mailbox access as verified platform staff.',
  options: [
    '--member <user>  Auth UUID or exact login email',
    '--ensure-owner   ensure the verified account owns its matching personal address',
    '--apply          commit the operation (default: dry-run)',
  ],
  usage: 'ttr mail admin <inspect|grant> <address> [options]',
};
