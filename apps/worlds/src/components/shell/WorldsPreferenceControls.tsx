import type { WorldsLocale, WorldsTranslator } from '../../i18n/messages.ts';
import { cx } from './class-names.ts';
import { MoonIcon, SunIcon } from './icons.tsx';
import { withWorldsLocale } from './paths.ts';

const THEME_STORAGE_KEY = 'theme';

/** Flips the document theme class and remembers the choice per browser. */
export function toggleWorldsTheme(
  root: HTMLElement = document.documentElement
) {
  const dark = !root.classList.contains('dark');
  root.classList.toggle('dark', dark);
  root.classList.toggle('light', !dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, dark ? 'dark' : 'light');
  } catch {
    // Storage can be unavailable in private windows; the class still applies.
  }
  return dark ? 'dark' : 'light';
}

const controlClass =
  'inline-flex h-9 items-center justify-center rounded-md px-2.5 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring';

type WorldsPreferenceControlsProps = {
  t: WorldsTranslator;
  locale: WorldsLocale;
  currentHref: string;
};

export function WorldsPreferenceControls({
  t,
  locale,
  currentHref,
}: WorldsPreferenceControlsProps) {
  const locales = [
    { id: 'en', label: 'EN', name: t('common.english') },
    { id: 'vi', label: 'VI', name: t('common.vietnamese') },
  ] as const;
  return (
    <div className="flex items-center gap-1">
      <nav aria-label={t('common.language')} className="flex items-center">
        {locales.map((option) => (
          <a
            key={option.id}
            href={withWorldsLocale(currentHref, option.id)}
            lang={option.id}
            hrefLang={option.id}
            title={option.name}
            aria-label={option.name}
            aria-current={option.id === locale ? 'true' : undefined}
            className={cx(
              controlClass,
              option.id === locale
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            {option.label}
          </a>
        ))}
      </nav>
      <button
        type="button"
        aria-label={t('common.theme_toggle')}
        title={t('common.theme_toggle')}
        onClick={() => toggleWorldsTheme()}
        className={cx(
          controlClass,
          'w-9 px-0 text-muted-foreground hover:bg-accent hover:text-foreground'
        )}
      >
        <SunIcon className="size-4 dark:hidden" />
        <MoonIcon className="hidden size-4 dark:block" />
      </button>
    </div>
  );
}
