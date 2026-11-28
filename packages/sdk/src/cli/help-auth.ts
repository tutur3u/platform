import type { HelpTopic } from './help-format';

export const authHelp = {
  auth: {
    description: 'Refresh MFA for the current CLI account in your browser.',
    examples: ['ttr auth step-up'],
    options: [],
    usage: 'ttr auth step-up',
  },
  login: {
    description:
      'Creates a dedicated Tuturuuu CLI session. Use --copy when a browser callback is not available.',
    examples: [
      'ttr login',
      'ttr login --copy',
      'ttr login --token <cli-token> --base-url http://localhost:7803',
    ],
    options: [
      '--fresh-mfa                  force a new authenticator challenge',
      '--copy                       print a login URL and read the copied token from stdin',
      '--token <token>              exchange an existing short-lived CLI token',
      '--base-url <url>             login against another Tuturuuu origin',
    ],
    usage:
      'ttr login [--fresh-mfa | --copy] [--token <token>] [--base-url <url>]',
  },
  logout: {
    description: 'Clears the saved Tuturuuu CLI session and selected context.',
    examples: ['ttr logout'],
    usage: 'ttr logout',
  },
} satisfies Record<string, HelpTopic>;
