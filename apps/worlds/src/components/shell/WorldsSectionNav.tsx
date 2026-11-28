import { useId, useState } from 'react';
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
  return (
    <nav
      aria-label={t('shell.nav_label')}
      className="order-last w-full md:order-none md:w-auto"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) setOpen(false);
      }}
    >
      <button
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
          'gap-1 md:flex md:flex-row md:items-center',
          open ? 'mt-2 flex flex-col' : 'hidden'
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
