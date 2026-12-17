/// <reference path="../env.d.ts" />
import { useNavigate } from '@tanstack/react-router';
import {
  createTranslator,
  MarketingShell,
  shellNavOffset,
} from '@tuturuuu/marketing-shell';
import {
  type CSSProperties,
  type ReactNode,
  memo,
  Suspense,
  useCallback,
  useMemo,
  useState,
} from 'react';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import logo from '../assets/tuturuuu-logo.png?no-inline';
import { Footer } from '../components/chrome';
import { ComingSoon, Hero, OverallBar } from '../components/hero';
import { HostingSection } from '../components/hosting';
import { MigrationSection } from '../components/migration';
import { TrackGlance } from '../components/pulse';
import type { Lang } from '../components/shared';
import { TimelineSection } from '../components/timeline';
import { TracksSection } from '../components/tracks';
import { initialLiveData } from '../live/initial-data';
import { mergeLiveData, type LiveData } from '../live/model';
import type { CommitWindow } from '../insights/commits';
import { CommitSummary } from '../components/insights/commit-summary';
import { pagePath, ROUTE_PATHS } from '../seo';
import { BUILD_HOSTING } from '../live/build-hosting';
import type { DeliveryFacts } from '../live/status';
import { buildView, type RoadmapView } from '../view-model';
import { BUILD_ACTIVITY } from '../insights/build-activity';
import { buildInsights } from '../insights/model';
import { useLazyHistory } from '../insights/use-lazy-history';
import { changelog } from '../changelog/data';
import { ShippedTile } from '../components/insights/kpis';
import { CommitTiles } from '../components/insights/commit-tiles';
import { PulseSection } from '../components/insights/pulse-section';
import {
  ProductionUpdates,
  UpdatesTeaser,
} from '../components/insights/updates';
import { NotesEmpty, PatchNotes } from '../components/insights/patch-notes';
import { shownState } from '../components/live-label';
import { FeaturePreviewsSlot } from '../components/feature-previews-slot';
import { StoreReleases } from '../components/store-releases';
import { RoadmapTabs, skipToTabs } from '../components/tabs';
import { DayPlanSection } from '../components/day-plan/day-plan-section';
import type { DayPlanState } from '../day-plan/model';

/** The public page never reads who is viewing; the tab links to the staff page. */
const LOCKED: DayPlanState = { kind: 'locked' };

export function RoadmapPage({
  lang,
  observation,
  renderHeader,
  activityExtras,
  stackLead,
  delivery,
}: {
  lang: Lang;
  observation?: { live?: LiveData; commits?: CommitWindow } | null;
  /** What production serves, when read later than this build. */
  delivery?: DeliveryFacts;
  /** Replaces the default hero above the tabs. */
  renderHeader?: (view: RoadmapView) => ReactNode;
  /** Charts shown in the Activity tab between the pulse and the updates. */
  activityExtras?: (view: RoadmapView) => ReactNode;
  /** Leads the Tech stack tab, above hosting and the move to tuturuuu.com. */
  stackLead?: ReactNode;
}) {
  const navigate = useNavigate();
  const setLang = useCallback(
    (next: Lang) => {
      if (next !== lang)
        void navigate({ to: ROUTE_PATHS.roadmap[next], resetScroll: false });
    },
    [lang, navigate]
  );
  const [navCompact, setNavCompact] = useState(false);
  const onDock = useCallback((docked: boolean) => {
    setNavCompact(docked);
  }, []);
  const t = lang === 'en' ? en : vi;
  const initialData = initialLiveData();
  const scheduled =
    observation?.live &&
    observation.live.generatedAt >= initialData.generatedAt;
  const data = scheduled
    ? mergeLiveData(initialData, observation.live as LiveData)
    : initialData;

  return (
    <RoadmapFrame
      lang={lang}
      navCompact={navCompact}
      onLocaleChange={setLang}
      skip={
        <a className="skip-link" href="#sections" onClick={skipToTabs}>
          {t.skip}
        </a>
      }
    >
      <RoadmapMain
        t={t}
        lang={lang}
        data={data}
        now={Date.parse(data.generatedAt)}
        commits={scheduled ? observation.commits : undefined}
        onDock={onDock}
        renderHeader={renderHeader}
        activityExtras={activityExtras}
        stackLead={stackLead}
        delivery={delivery}
      />
    </RoadmapFrame>
  );
}

/**
 * The roadmap's frame, shared with the staff Day plan page: the themed
 * root, the skip link and the marketing shell.
 */
export function RoadmapFrame({
  lang,
  navCompact,
  onLocaleChange,
  skip,
  signInHref = 'https://tuturuuu.com/login',
  children,
}: {
  lang: Lang;
  navCompact: boolean;
  onLocaleChange: (next: Lang) => void;
  /** A skip link, first in the page. */
  skip?: ReactNode;
  signInHref?: string;
  children: ReactNode;
}) {
  const shellT = useMemo(() => createTranslator(lang), [lang]);
  return (
    <div
      className="roadmap"
      lang={lang}
      data-source-sha={__ROADMAP_BUILD_SHA__}
      data-nav-compact={navCompact ? '' : undefined}
      style={
        {
          '--shell-nav-offset': `${shellNavOffset(navCompact)}px`,
        } as CSSProperties
      }
    >
      {skip}
      <MarketingShell
        locale={lang}
        logoSrc={logo}
        onLocaleChange={onLocaleChange}
        navCompact={navCompact}
        pathname={pagePath('roadmap', lang)}
        signInHref={signInHref}
        t={shellT}
      >
        {children}
      </MarketingShell>
    </div>
  );
}

/** The roadmap's main landmark with its page layout. */
export function RoadmapPageMain({ children }: { children: ReactNode }) {
  return <main className="page rm-page">{children}</main>;
}

/**
 * Every section, memoised: docking the navbar (a scroll-driven state change
 * on the page) re-renders only the shell, never the 8,000-node track list.
 *
 * A compact hero, then six tabs. Every panel renders on the server, so
 * crawlers, no-JS readers and the live refresh see all of them; the URL
 * fragment picks the visible one (components/tabs.tsx).
 */
const RoadmapMain = memo(function RoadmapMain({
  t,
  lang,
  data,
  now,
  commits,
  onDock,
  renderHeader,
  activityExtras,
  stackLead,
  delivery,
}: {
  t: typeof en;
  lang: Lang;
  data: LiveData;
  now: number;
  commits?: CommitWindow;
  onDock: (docked: boolean) => void;
  renderHeader?: (view: RoadmapView) => ReactNode;
  activityExtras?: (view: RoadmapView) => ReactNode;
  stackLead?: ReactNode;
  delivery?: DeliveryFacts;
}) {
  const view = useMemo(
    () => buildView(data, now, undefined, BUILD_HOSTING, undefined, delivery),
    [data, now, delivery]
  );
  const lazy = useLazyHistory();
  const insights = useMemo(
    () => buildInsights(view, data, BUILD_ACTIVITY, now),
    [view, data, now]
  );
  // Hydration boundaries (nothing suspends; the server renders all of it):
  // below the hero, React hydrates section by section, yielding between
  // them and starting with the one a reader interacts with.
  const panels = {
    overview: (
      <>
        <OverallBar totals={view.totals} t={t} />
        <TrackGlance t={t} view={view} />
        <ComingSoon t={t} lang={lang} />
        <Suspense>
          <UpdatesTeaser t={t} lang={lang} updates={insights.updates} />
        </Suspense>
      </>
    ),
    tracks: (
      <>
        <TracksSection t={t} lang={lang} view={view} onDock={onDock} />
        <Suspense>
          <TimelineSection
            t={t}
            lang={lang}
            view={view}
            live={data}
            now={now}
          />
        </Suspense>
      </>
    ),
    activity: (
      <>
        {BUILD_ACTIVITY.commits ? (
          <CommitTiles
            t={t}
            lang={lang}
            commits={BUILD_ACTIVITY.commits}
            today={view.today}
            now={now}
          />
        ) : (
          <ShippedTile t={t} lang={lang} insights={insights} />
        )}
        <Suspense>
          <PulseSection
            t={t}
            lang={lang}
            insights={insights}
            activity={BUILD_ACTIVITY}
            lazy={lazy}
            today={view.today}
            now={now}
          />
        </Suspense>
        {activityExtras?.(view)}
        <Suspense>
          <div
            className={`catchup${changelog?.releases.length ? '' : ' catchup-single'}`}
          >
            <ProductionUpdates t={t} lang={lang} updates={insights.updates} />
            <PatchNotes t={t} lang={lang} changelog={changelog} />
            {changelog?.releases.length ? null : <NotesEmpty t={t} />}
          </div>
        </Suspense>
      </>
    ),
    releases: (
      <div className="grid gap-8">
        <FeaturePreviewsSlot lang={lang} t={t.featurePreviews} />
        <StoreReleases lang={lang} t={t.storeReleases} now={now} />
      </div>
    ),
    stack: (
      <>
        {stackLead}
        <Suspense>
          <HostingSection
            t={t}
            lang={lang}
            view={view}
            main={data.main}
            hosting={BUILD_HOSTING}
          />
          <MigrationSection t={t} lang={lang} hosting={BUILD_HOSTING} />
        </Suspense>
      </>
    ),
    dayplan: <DayPlanSection t={t} lang={lang} state={LOCKED} now={now} />,
  };
  return (
    <RoadmapPageMain>
      {renderHeader ? (
        renderHeader(view)
      ) : (
        <>
          <Hero
            t={t}
            view={view}
            lang={lang}
            insights={insights}
            generatedAt={data.generatedAt}
            commitCount={commits?.days.reduce((sum, day) => sum + day[1], 0)}
            shown={shownState('snapshot', data.source)}
          />
          {commits && (
            <CommitSummary
              t={t}
              lang={lang}
              commits={commits}
              checkedAt={data.generatedAt}
            />
          )}
        </>
      )}
      <RoadmapTabs
        label={t.tabs.label}
        labels={t.tabs}
        panels={panels}
        path={ROUTE_PATHS.roadmap[lang]}
      />
      <Footer t={t} liveCheckFailed={false} />
    </RoadmapPageMain>
  );
});
