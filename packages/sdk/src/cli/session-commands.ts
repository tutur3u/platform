import { type FlagValue } from './args';
import type { CliConfig } from './config';
import { login } from './login-command';
import { runLogoutCommand } from './logout-command';
import { getMfaFreshness, stepUpCliSession } from './mfa';
import { render } from './render';
import { runSessionsCommand } from './sessions-command';

/** `login`, `logout`, `auth step-up` and `sessions`; false for other groups. */
export async function runSessionCommand(options: {
  action?: string;
  config: CliConfig;
  firstId?: string;
  flags: Record<string, FlagValue>;
  group: string;
  json: boolean;
  positionals: string[];
}) {
  const { action, config, firstId, flags, group, json, positionals } = options;
  if (group === 'login') {
    await login(flags, config, positionals);
  } else if (group === 'sessions') {
    await runSessionsCommand(action, firstId, { config, json });
  } else if (group === 'auth' && action === 'step-up') {
    const updated = await stepUpCliSession(config);
    render({ mfa: getMfaFreshness(updated.session.accessToken) }, { json });
  } else if (group === 'logout') {
    await runLogoutCommand({ config, json });
  } else {
    return false;
  }
  return true;
}
