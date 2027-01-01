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
    commands: [
      'remote <ssh-alias|host>      give another machine its own session over ssh',
    ],
    examples: [
      'ttr login',
      'ttr login --copy',
      'ttr login --token <cli-token> --base-url http://localhost:7803',
      'ttr login remote macbook1',
      'ttr login remote me@devbox --ttl 60 --label "Devbox via M4"',
    ],
    options: [
      '--fresh-mfa                  force a new authenticator challenge',
      '--copy                       print a login URL and read the copied token from stdin',
      '--token <token|->            exchange a short-lived CLI token; - reads it from stdin',
      '--base-url <url>             login against another Tuturuuu origin',
      '--ttl <seconds>              remote: token lifetime, 10-120 (default 120)',
      '--label <label>              remote: session label (default "<host> via <this host>")',
      '--remote-ttr <path>          remote: ttr executable on the host (default ttr)',
    ],
    usage:
      'ttr login [--fresh-mfa | --copy] [--token <token|->] [--base-url <url>] | ttr login remote <ssh-alias|host> [--ttl <seconds>] [--label <label>]',
  },
  sessions: {
    commands: [
      "list                         show this account's CLI sessions",
      'revoke <session-id>          end one session; others keep working',
    ],
    description:
      'Lists and revokes CLI sessions, including sessions created by ttr login remote. A remote session can only revoke itself.',
    examples: ['ttr sessions list', 'ttr sessions revoke <session-id>'],
    options: ['--json                       print JSON'],
    usage: 'ttr sessions <list|revoke <session-id>> [--json]',
  },
  logout: {
    description:
      'Ends this CLI session on the server, then clears the saved session and selected context. Access already issued can work until it expires. If the server cannot confirm, the saved session is still cleared and the command exits with 5.',
    examples: ['ttr logout', 'ttr logout --json'],
    options: ['--json                       print JSON'],
    usage: 'ttr logout [--json]',
  },
} satisfies Record<string, HelpTopic>;
