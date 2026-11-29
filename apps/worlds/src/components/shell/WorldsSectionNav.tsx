import { useId, useRef, useState } from 'react';
import type { WorldsLocale, WorldsTranslator } from '../../i18n/messages.ts';
import { cx } from './class-names.ts';
import {
  CloseIcon,
  ExploreIcon,
  HubIcon,
  LabsIcon,
  MenuIcon,
  MindIcon,
  StudioIcon,
  type WorldsIcon,
} from './icons.tsx';
import {
  WORLDS_SECTIONS,
  type WorldsSectionId,
  withWorldsLocale,
} from './paths.ts';

export const worldsSectionIcons: Record<WorldsSectionId, WorldsIcon> = {
  hub: HubIcon,
  explore: ExploreIcon,
  mind: MindIcon,
  labs: LabsIcon,
  studio: StudioIcon,
};

type WorldsSectionNavProps = {
  t: WorldsTranslator;
  locale: WorldsLocale;
  active: WorldsSectionId;
};

export function WorldsSectionNav({ t, locale, active }: WorldsSectionNavProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <nav
      aria-label={t('shell.nav_label')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        toggle.current?.focus();
      }}
      // Tabbing past the menu closes it, so it cannot cover the next control.
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="inline-flex size-9 items-center justify-center rounded-md text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={open ? t('shell.menu_close') : t('shell.menu_open')}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <CloseIcon /> : <MenuIcon />}
      </button>
      <ul
        id={listId}
        className={cx(
          'gap-1 md:static md:flex md:flex-row md:items-center md:border-0 md:bg-transparent md:p-0 md:shadow-none',
          open
            ? 'absolute inset-x-0 top-full flex flex-col border-border border-b bg-background px-4 py-2 shadow-elevation-2'
            : 'hidden'
        )}
      >
        {WORLDS_SECTIONS.map((section) => {
          const Icon = worldsSectionIcons[section.id];
          const current = section.id === active;
          return (
            <li key={section.id}>
              <a
                href={withWorldsLocale(section.href, locale)}
                aria-current={current ? 'page' : undefined}
                data-section={section.id}
                className={cx(
                  'flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring',
                  current
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <Icon />
                {t(`shell.tabs.${section.id}`)}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
