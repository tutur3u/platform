import { ChevronRight } from '@tuturuuu/icons/lucide';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../../i18n';
import { slides } from '../../lib/sliding-mark';
import { AppSymbol } from '../../routes/apps/app-logo';
import type { SettingsPlace, settingsFound } from './list';
import { useKept } from './mac-api';

const Mark = ({ place }: { place: SettingsPlace }) =>
  place.group === 'apps' ? (
    <AppSymbol app={place.app} className="size-4 text-muted-foreground" />
  ) : (
    <place.icon aria-hidden="true" />
  );

const Arrow = () => (
  <ChevronRight aria-hidden="true" className="settings-shell-arrow" />
);

/**
 * The pages of Settings. Its groups fold, and stay as somebody left them. The
 * long list of the Library is folded each time Settings opens, until somebody
 * unfolds it or arrives at a page of it, for example from a search or a link.
 */
export function SettingsNavigation({
  groups,
  place,
  isSearching,
  id,
  choose,
  children,
}: {
  groups: ReturnType<typeof settingsFound>;
  /** The page in front. */
  place: SettingsPlace | undefined;
  /** Then everything that was found is in sight, and nothing folds. */
  isSearching: boolean;
  id: string;
  choose: (place: SettingsPlace) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const { kept, keep } = useKept();
  const isInLibrary = place?.group === 'lumen';
  const [arrivedAt, setArrivedAt] = useState(place?.id);
  /** What is unfolded for now, over what was kept. */
  const [inSight, setInSight] = useState<readonly SettingsPlace['group'][]>(
    isInLibrary ? ['lumen', 'apps'] : []
  );
  if (arrivedAt !== place?.id) {
    setArrivedAt(place?.id);
    if (isInLibrary) setInSight(['lumen', 'apps']);
  }
  const isFolded = (group: SettingsPlace['group']) =>
    !isSearching &&
    !inSight.includes(group) &&
    (group === 'lumen' || kept[`fold.${group}`] === true);
  const turn = (group: SettingsPlace['group']) => {
    const isOpen = !isFolded(group);
    const others = inSight.filter((one) => one !== group);
    setInSight(group === 'lumen' && !isOpen ? [...others, group] : others);
    if (group !== 'lumen') keep(`fold.${group}`, isOpen);
  };
  /** Opens and folds one list. It says whether the page in front is in it. */
  const fold = (group: SettingsPlace['group']) => ({
    type: 'button' as const,
    'aria-expanded': !isFolded(group),
    'aria-controls': `${id}-${group}-pages`,
    'data-holds': isFolded(group) && place?.group === group ? '' : undefined,
    onClick: () => turn(group),
  });
  const items = (places: readonly SettingsPlace[]) =>
    places.map((entry) => (
      <li key={entry.id}>
        <button
          type="button"
          className="settings-shell-item"
          data-slot="sidebar-menu-button"
          data-active={entry === place}
          aria-current={entry === place ? 'page' : undefined}
          onClick={() => choose(entry)}
        >
          <Mark place={entry} />
          <span className="min-w-0">{t(entry.name)}</span>
        </button>
      </li>
    ));
  return (
    <nav
      aria-label={t('place.settings')}
      className="settings-shell-groups"
      ref={slides}
    >
      {groups.map((group) => {
        const inLumen = group.places.filter((one) => one.group === 'lumen');
        return (
          <div
            key={group.id}
            role="group"
            aria-labelledby={`${id}-${group.id}`}
            className="settings-shell-group"
          >
            {isSearching ? (
              <p
                id={`${id}-${group.id}`}
                className="settings-shell-group-label"
              >
                {t(group.name)}
              </p>
            ) : (
              <button
                {...fold(group.id)}
                id={`${id}-${group.id}`}
                className="settings-shell-group-label"
              >
                {t(group.name)}
                <Arrow />
              </button>
            )}
            <ul id={`${id}-${group.id}-pages`} hidden={isFolded(group.id)}>
              {items(group.places.filter((one) => one.group !== 'lumen'))}
              {inLumen.length > 0 && (
                <li>
                  {isSearching ? (
                    <p className="settings-shell-inside">
                      <AppSymbol app="lumen" className="size-4" />
                      {t('place.group.lumen')}
                    </p>
                  ) : (
                    <button
                      {...fold('lumen')}
                      className="settings-shell-inside"
                    >
                      <AppSymbol app="lumen" className="size-4" />
                      {t('place.group.lumen')}
                      <Arrow />
                    </button>
                  )}
                  <ul
                    id={`${id}-lumen-pages`}
                    aria-label={t('place.group.lumen')}
                    hidden={isFolded('lumen')}
                  >
                    {items(inLumen)}
                  </ul>
                </li>
              )}
            </ul>
          </div>
        );
      })}
      {children}
    </nav>
  );
}
