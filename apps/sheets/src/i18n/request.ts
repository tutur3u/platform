import { resolveRequestLocale } from '@tuturuuu/utils/i18n-root-locale';
import { getRequestConfig } from 'next-intl/server';
import { routing } from './routing';

type Locale = (typeof routing.locales)[number];
type Messages = Record<string, unknown>;

/**
 * Shared shell namespaces, one `shell-messages/<locale>.<namespace>.json`
 * fragment each. `common` is sharded as `<locale>.common-<n>.json`.
 */
export const SHELL_NAMESPACES = [
  'account-integrations',
  'account_switcher',
  'command_launcher',
  'experimental-ui',
  'external-projects',
  'mobile_dock',
  'nav-upgrade-dialog',
  'notifications',
  'onboarding_guide',
  'public_profile',
  'satellite-account-settings',
  'satellite-workspace-settings',
  'search',
  'settings',
  'settings-account',
  'upgrade_dialog',
  'version-badge',
  'workspace-invitation',
  'workspace-settings-layout',
  'ws-invite-links',
  'ws-members',
  'ws-roles',
  'ws-settings',
] as const;

export const COMMON_SHARDS = [1, 2, 3] as const;

async function loadMessages(locale: Locale): Promise<Messages> {
  const [bundle, commonShards, shell] = await Promise.all([
    import(`../../messages/${locale}.json`),
    Promise.all(
      COMMON_SHARDS.map(
        (shard) => import(`./shell-messages/${locale}.common-${shard}.json`)
      )
    ),
    Promise.all(
      SHELL_NAMESPACES.map(
        async (namespace) =>
          [
            namespace,
            (await import(`./shell-messages/${locale}.${namespace}.json`))
              .default as Messages,
          ] as const
      )
    ),
  ]);
  return {
    ...(bundle.default as Messages),
    ...Object.fromEntries(shell),
    common: Object.assign(
      {},
      ...commonShards.map((shard) => shard.default as Messages)
    ),
  };
}

export default getRequestConfig(
  async ({ locale: localeOverride, requestLocale }) => {
    const locale = resolveRequestLocale(
      routing.locales,
      localeOverride ?? (await requestLocale),
      routing.defaultLocale
    );
    return { locale, messages: await loadMessages(locale) };
  }
);
