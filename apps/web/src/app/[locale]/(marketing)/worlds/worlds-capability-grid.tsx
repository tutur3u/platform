import { useTranslations } from 'next-intl';
import { WorldsHallSchematic } from './worlds-hall-schematic';
import type { WorldsPillarLinks } from './worlds-links';
import { WorldsPillarCard } from './worlds-pillar-card';
import { WORLDS_PUBLISHED_HOST } from './worlds-pillars';

function sectionLink(href: string | null, label: string) {
  return href ? { href, label } : null;
}

/**
 * The four Worlds sections. Explore leads with the hall plan; its entry link
 * is the page's primary action, so the card itself carries none.
 */
export function WorldsCapabilityGrid({ links }: { links: WorldsPillarLinks }) {
  const t = useTranslations('worlds_marketing');

  return (
    <div className="mt-12 grid gap-4 md:grid-cols-3">
      <WorldsPillarCard
        id="explore"
        className="md:col-span-3 md:grid md:grid-cols-[3fr_2fr] md:items-start md:gap-6"
        copy={{
          name: t('explore.name'),
          summary: t('explore.summary'),
          points: [
            t('explore.points.hall'),
            t('explore.points.rooms'),
            t('explore.points.nearby'),
          ],
        }}
      >
        <WorldsHallSchematic />
      </WorldsPillarCard>
      <WorldsPillarCard
        id="mind"
        copy={{
          name: t('mind.name'),
          summary: t('mind.summary'),
          points: [t('mind.points.graph'), t('mind.points.patches')],
          link: sectionLink(links.mind, t('mind.open')),
        }}
      />
      <WorldsPillarCard
        id="labs"
        copy={{
          name: t('labs.name'),
          summary: t('labs.summary'),
          points: [
            t('labs.points.economy'),
            t('labs.points.budget'),
            t('labs.points.bridge'),
          ],
          link: sectionLink(links.labs, t('labs.open')),
        }}
      />
      <WorldsPillarCard
        id="studio"
        copy={{
          name: t('studio.name'),
          summary: t('studio.summary'),
          points: [
            t('studio.points.editor'),
            t('studio.points.generate'),
            t('studio.points.publish', { host: WORLDS_PUBLISHED_HOST }),
          ],
          note: t('studio.boundary'),
          link: sectionLink(links.studio, t('studio.open')),
        }}
      />
    </div>
  );
}
