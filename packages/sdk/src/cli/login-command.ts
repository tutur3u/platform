import { TuturuuuUserClient } from '../platform';
import { type FlagValue, getFlag } from './args';
import {
  buildLoginUrl,
  createCliPkce,
  exchangeCliToken,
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
import { exchangeFreshBrowserSession } from './mfa';

async function saveSession(
  config: CliConfig,
  payload: Awaited<ReturnType<typeof exchangeCliToken>>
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
      'Session: Tuturuuu CLI',
      'Current workspace: personal',
      `Config: ${getDefaultConfigPath()}`,
    ].join('\n')}\n`
  );
}

export async function login(
  flags: Record<string, FlagValue>,
  config: CliConfig
) {
  config.baseUrl = normalizeHostBaseUrl(
    getFlag(flags, 'base-url') || config.baseUrl
  );
  const directToken = getFlag(flags, 'token');

  if (flags['fresh-mfa']) {
    if (directToken || flags.copy)
      throw new Error('--fresh-mfa requires browser login.');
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
