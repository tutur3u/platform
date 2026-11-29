import { TuturuuuUserClient } from '../platform';
import { type FlagValue, getFlag } from './args';
import {
  buildLoginUrl,
  createCliPkce,
  exchangeCliToken,
  exchangeRemoteLoginToken,
  isRemoteLoginToken,
  readSecretFromStdin,
  readTokenFromStdin,
  receiveTokenFromBrowser,
} from './auth';
import {
  type CliConfig,
  getDefaultConfigPath,
  normalizeHostBaseUrl,
  resolveCliTasksBaseUrl,
  writeCliConfig,
} from './config';
import { loginRemote } from './login-remote';
import { exchangeFreshBrowserSession } from './mfa';

async function saveSession(
  config: CliConfig,
  payload: Awaited<ReturnType<typeof exchangeCliToken>> & { label?: string }
) {
  const session = {
    accessToken: payload.session.access_token,
    expiresAt: payload.session.expires_at,
    refreshExpiresAt: payload.session.refresh_expires_at,
    refreshToken: payload.session.refresh_token,
    tokenType: payload.session.token_type,
  };
  const nextConfig: CliConfig = {
    ...config,
    currentBoardId: undefined,
    currentLabelId: undefined,
    currentListId: undefined,
    currentProjectId: undefined,
    currentTaskId: undefined,
    currentWorkspaceId: 'personal',
    session,
  };
  await writeCliConfig(nextConfig);

  const email =
    payload.email ??
    (await new TuturuuuUserClient({
      accessToken: session.accessToken,
      baseUrl: nextConfig.baseUrl,
      expiresAt: session.expiresAt,
      refreshToken: session.refreshToken,
      tasksBaseUrl:
        nextConfig.tasksBaseUrl ?? resolveCliTasksBaseUrl(nextConfig.baseUrl),
    }).users
      .profile()
      .then((profile: { email?: string | null }) => profile.email)
      .catch(() => null));

  process.stdout.write(
    `${[
      email
        ? `Logged in as ${email}.`
        : 'Logged in with your Tuturuuu account.',
      `Session: ${payload.label ?? 'Tuturuuu CLI'}`,
      'Current workspace: personal',
      `Config: ${getDefaultConfigPath()}`,
    ].join('\n')}\n`
  );
}

export async function login(
  flags: Record<string, FlagValue>,
  config: CliConfig,
  positionals: string[] = []
) {
  if (positionals[1] === 'remote') {
    // The saved session's tokens only ever go to the origin that issued them.
    if (getFlag(flags, 'base-url')) {
      throw new Error(
        'ttr login remote uses the saved base URL; drop --base-url.'
      );
    }
    await loginRemote(positionals, flags, config);
    return;
  }
  config.baseUrl = normalizeHostBaseUrl(
    getFlag(flags, 'base-url') || config.baseUrl
  );
  if (positionals[1]) {
    throw new Error('Usage: ttr login [remote <ssh-alias|host>]');
  }

  const tokenFlag = getFlag(flags, 'token');
  if (flags['fresh-mfa'] && (tokenFlag || flags.copy)) {
    throw new Error('--fresh-mfa requires browser login.');
  }
  if (tokenFlag && tokenFlag !== '-' && isRemoteLoginToken(tokenFlag)) {
    throw new Error(
      'Remote login tokens are read from stdin only; use ttr login remote.'
    );
  }
  const directToken =
    tokenFlag === '-' ? await readSecretFromStdin() : tokenFlag;

  if (directToken && isRemoteLoginToken(directToken)) {
    await saveSession(
      config,
      await exchangeRemoteLoginToken({
        baseUrl: config.baseUrl,
        token: directToken,
      })
    );
    return;
  }

  if (flags['fresh-mfa']) {
    await saveSession(
      config,
      await exchangeFreshBrowserSession(config.baseUrl)
    );
    return;
  }

  if (directToken) {
    await saveSession(
      config,
      await exchangeCliToken({ baseUrl: config.baseUrl, token: directToken })
    );
    return;
  }

  if (flags.copy) {
    const state = crypto.randomUUID();
    const { codeChallenge, codeVerifier } = createCliPkce();
    const url = buildLoginUrl({
      baseUrl: config.baseUrl,
      mode: 'copy',
      codeChallenge,
      state,
    });
    process.stdout.write(
      `Open this URL, copy the token, then paste it below:\n${url}\n`
    );
    await saveSession(
      config,
      await exchangeCliToken({
        baseUrl: config.baseUrl,
        codeVerifier,
        token: await readTokenFromStdin(),
      })
    );
    return;
  }

  const handoff = await receiveTokenFromBrowser(config.baseUrl);
  await saveSession(
    config,
    await exchangeCliToken({ baseUrl: config.baseUrl, ...handoff })
  );
}
