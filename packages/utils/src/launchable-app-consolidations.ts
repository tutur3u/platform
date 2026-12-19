import { LAUNCHABLE_APPS, type LaunchableAppSlug } from './launchable-apps';

type RegistryApp = (typeof LAUNCHABLE_APPS)[number];

/** A registry app whose aliases may include names of apps it absorbed. */
export type LauncherApp = RegistryApp extends infer App
  ? App extends RegistryApp
    ? Omit<App, 'aliases'> & { aliases: readonly string[] }
    : never
  : never;

/**
 * Apps whose product lives inside another app. Their registry entries stay so
 * legacy hosts, redirects and tooling still resolve them, but launchers list
 * only the host app. Worlds hosts Hive and Mind and has no launcher entry, so
 * those two drop out of launchers without folding into another entry.
 */
export const CONSOLIDATED_LAUNCHABLE_APPS = {
  hive: 'worlds',
  lettin: 'wiki',
  mind: 'worlds',
  parley: 'meet',
} as const satisfies Partial<Record<LaunchableAppSlug, string>>;

export type ConsolidatedLaunchableAppSlug =
  keyof typeof CONSOLIDATED_LAUNCHABLE_APPS;

export function isConsolidatedLaunchableApp(
  slug: string
): slug is ConsolidatedLaunchableAppSlug {
  return Object.hasOwn(CONSOLIDATED_LAUNCHABLE_APPS, slug);
}

function consolidatedNamesFor(hostSlug: string) {
  return LAUNCHABLE_APPS.filter(
    (app) =>
      isConsolidatedLaunchableApp(app.slug) &&
      CONSOLIDATED_LAUNCHABLE_APPS[app.slug] === hostSlug
  ).flatMap((app) => [app.title, ...app.aliases]);
}

/**
 * Apps a launcher lists: every launchable app except consolidated ones, with
 * each consolidated app's names added to its host's aliases so a search for
 * the old name finds the app that now serves it.
 */
export const LAUNCHER_APPS: readonly LauncherApp[] = LAUNCHABLE_APPS.filter(
  (app) => !isConsolidatedLaunchableApp(app.slug)
).map((app): LauncherApp => {
  const merged = consolidatedNamesFor(app.slug).filter(
    (name) =>
      name.toLowerCase() !== app.title.toLowerCase() &&
      !app.aliases.some((alias) => alias.toLowerCase() === name.toLowerCase())
  );
  return merged.length ? { ...app, aliases: [...app.aliases, ...merged] } : app;
});
