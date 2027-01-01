import { Activity, use, useState } from 'react';
import { useI18n } from '../../i18n';
import { LocalSection } from './engine-page';
import { BarPlace } from './in-bar';
import type { SettingsPlace } from './list';
import { PageBoundary } from './page-boundary';
import { pageModule } from './page-module';

function PageContent({ place, part }: { place: SettingsPlace; part?: string }) {
  if (!place.page) return null;
  const { default: Page } = use(pageModule(place.page));
  const id = place.id;
  if (
    id === 'skills' ||
    id === 'projects' ||
    id === 'datasets' ||
    id === 'history' ||
    id === 'profile' ||
    id === 'data' ||
    id === 'backups' ||
    id === 'lumen-memory'
  )
    return (
      <LocalSection kind={id === 'lumen-memory' ? 'memory' : id}>
        <Page part={part} />
      </LocalSection>
    );
  return <Page part={part} />;
}

/**
 * The page in sight, and all others built behind it, so that a click only has
 * to show one. A hidden page asks for nothing and runs nothing. One that was
 * left is built again, so it opens at its top.
 */
function usePages(
  shown: SettingsPlace | undefined,
  part: string | undefined,
  here: readonly SettingsPlace[]
) {
  const [opened, setOpened] = useState<{
    place?: SettingsPlace;
    /** Some pages look only once at the part they open with. */
    part?: string;
    /** How often each page was left. */
    left: Readonly<Record<string, number>>;
  }>({ left: {} });
  if (shown && shown !== opened.place) {
    const { place, left } = opened;
    setOpened({
      ...{ place: shown, part },
      left: place ? { ...left, [place.id]: (left[place.id] ?? 0) + 1 } : left,
    });
  }
  return here.map((place) => {
    const isShown = place === shown;
    const own = isShown ? (opened.part ?? '') : '';
    const key = `${place.id}/${opened.left[place.id] ?? 0}/${own}`;
    return { place, isShown, key };
  });
}

export function BuiltPages({
  here,
  shown,
  part,
  titleId,
  bar,
}: {
  here: readonly SettingsPlace[];
  shown?: SettingsPlace;
  /** What stands behind the shown page in the address. */
  part?: string;
  /** Of the title of the shown page. */
  titleId: string;
  bar: HTMLElement | null;
}) {
  const { t } = useI18n();
  return usePages(shown, part, here).map(({ place, isShown, key }) => {
    return (
      <Activity key={key} mode={isShown ? 'visible' : 'hidden'}>
        <div className="settings-shell-scroll">
          <div
            data-settings-id={place.id}
            data-page={isShown ? '' : undefined}
            className="settings-shell-page settings-shell-page-app"
          >
            {/* The bar above shows it, so here it is only for screen readers. */}
            <h2
              tabIndex={-1}
              id={isShown ? titleId : undefined}
              className="sr-only"
            >
              {t(place.name)}
            </h2>
            <PageBoundary>
              <BarPlace value={isShown ? bar : null}>
                <PageContent place={place} part={isShown ? part : undefined} />
              </BarPlace>
            </PageBoundary>
          </div>
        </div>
      </Activity>
    );
  });
}
