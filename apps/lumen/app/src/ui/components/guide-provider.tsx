import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, CircleHelp, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SCENARIOS, TOUR_STEPS, type TourStep } from '../../guide/scenario-catalog';
import { setupQuery } from '../guide-api';
import { useI18n } from '../i18n';
import { useSettingsNavigation } from '../settings-navigation';
import { Onboarding } from './onboarding';

const Context = createContext<{
  setup: () => void; jump: (feature: string) => void; tour: (from?: TourStep) => void;
  scenarioTour: (id: string, collection: string) => void;
} | null>(null);

export function useGuide() {
  const guide = useContext(Context);
  if (!guide) throw new Error('GuideProvider is missing');
  return guide;
}

export function GuideProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const settings = useSettingsNavigation();
  const setupState = useQuery(setupQuery);
  const [setupOpen, setSetup] = useState<boolean>();
  const [steps, setSteps] = useState<readonly TourStep[]>(TOUR_STEPS);
  const [targetCollection, setTarget] = useState<string>();
  const [index, setIndex] = useState<number>();
  const [anchor, setAnchor] = useState<HTMLElement>();
  const current = index === undefined ? undefined : steps[index];
  const setup = () => setSetup(true);

  function jump(feature: string, collection = targetCollection) {
    if (feature === 'generate' || feature === 'relations') {
      if (settings.tab) settings.close();
      void navigate({ to: '/c/$collectionId', params: { collectionId: collection ?? 'default-notes' } });
    } else if (feature === 'embeddings' || feature === 'retention' || feature === 'settings') {
      settings.open(feature === 'embeddings' ? 'local' : feature === 'retention' ? 'data' : 'general');
    } else if (feature === 'graph' || feature === 'chat' || feature === 'insights' || feature === 'guide') {
      void navigate({ to: `/${feature}` });
    } else if (feature === 'scenarios') setup();
    else if (collection && feature === 'import') void navigate({
      to: '/c/$collectionId', params: { collectionId: collection }, search: { layer: 'raw', add: true },
    });
    else void navigate({ to: '/data', search: { add: feature === 'import' ? true : undefined } });
  }

  function tour(from?: TourStep) {
    const next = from ? TOUR_STEPS.indexOf(from) : 0;
    setSteps(TOUR_STEPS);
    setTarget(undefined);
    setIndex(next);
    jump(TOUR_STEPS[next]!, 'default-notes');
  }

  function scenarioTour(id: string, collection: string) {
    const path = SCENARIOS.find((item) => item.id === id)?.tour.flatMap((step) => TOUR_STEPS.find((item) => item === step) ?? []) ?? [];
    if (!path.length) return tour();
    setTarget(collection);
    setSteps(path);
    setIndex(0);
    jump(path[0]!, collection);
  }

  function move(next: number) {
    setIndex(next >= steps.length ? undefined : next);
    if (steps[next]) jump(steps[next]!);
  }

  useEffect(() => {
    if (!current) { setAnchor(undefined); return; }
    let previous: HTMLElement | null = null;
    const find = () => {
      const next = document.getElementById(`guide-${current}`);
      if (!next || next === previous) return;
      previous?.classList.remove('tour-target');
      previous = next;
      next.classList.add('tour-target');
      next.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      setAnchor(next);
    };
    find();
    const watcher = new MutationObserver(find);
    watcher.observe(document.body, { childList: true, subtree: true });
    return () => { watcher.disconnect(); previous?.classList.remove('tour-target'); setAnchor(undefined); };
  }, [current]);

  const tourControls = current && index !== undefined && (
    <aside
      aria-label={t('guide.tour')} className="pointer-events-auto fixed inset-x-3 bottom-3 z-[100] mx-auto max-w-lg space-y-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-elevation-3"
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); setIndex(undefined); }
      }}>
      <div className="flex items-center gap-2">
        <CircleHelp className="size-4 text-info" aria-hidden="true" />
        <p className="font-semibold text-sm flex-1" aria-live="polite">{t(`guide.step.${current}`)}</p>
        <Button variant="ghost" size="icon" className="size-7" title={t('app.close')} aria-label={t('app.close')} onClick={() => setIndex(undefined)}><X /></Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-muted-foreground text-xs">{t('guide.progress', { n: index + 1, total: steps.length })}</span>
        <Button size="sm" variant="ghost" disabled={!index} onClick={() => move(index - 1)}><ArrowLeft />{t('guide.back')}</Button>
        <Button size="sm" onClick={() => move(index + 1)}>{t(index === steps.length - 1 ? 'guide.done' : 'guide.next')}<ArrowRight /></Button>
      </div>
    </aside>
  );
  const container = anchor?.closest('[role="dialog"]') ?? document.body;

  return (
    <Context.Provider value={{ setup, jump, tour, scenarioTour }}>
      {children}
      {(setupOpen ?? setupState.data?.firstRun) && <Onboarding open initial={setupState.data} onClose={() => setSetup(false)}
        onTour={(id, collection) => { setSetup(false); scenarioTour(id, collection); }} />}
      {tourControls && createPortal(tourControls, container)}
    </Context.Provider>
  );
}
