import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Component, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, onClear, onSave } from '../../this-mac';
import { TitleActions } from '../../app/title-actions';
import { EditHome, type LayoutSaving } from './edit-home';
import { type Card, type Layout, type LayoutSnapshot, localWidgets, spans } from '../../../../../src/shared/home-layout';
import { localDay } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { Garden } from '../habits/garden';
import { useOpen } from './home-api';
import { DrawnWidget, titleOf, useDrawings } from './widget';
import type { Draft } from './add-task';
import type { HomeState } from '../../../../../src/shared/home';
import { showLayout } from './show-layout';
import { HabitRow } from '../habits';
import { HomeHabits } from './habits';
import { useHabits } from '../habits/use-habits';
import { en, vi } from '../habits/words';

function WidgetPlaceholder() {
  const { t } = useI18n();
  return (
    <div role="status">
      <span className="sr-only">{t('ownHome.loading')}</span>
      <div aria-hidden="true" className="space-y-3">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3 w-2/3" />
      </div>
    </div>
  );
}

class WidgetBoundary extends Component<{ children: ReactNode; failed: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p role="alert">{this.props.failed}</p> : this.props.children; }
}

export type LayoutGuard = { current: LayoutSaving | null };

export function Cards({ state, calendar, tasks, addTask, draft, recent, recentTitle, session, guard }: {
  state: HomeState;
  /** The field for a new task. It never goes away with something in it. */
  addTask: ReactNode;
  draft: Pick<Draft, 'isOpen' | 'field'>;
  guard?: LayoutGuard;
  recentTitle: boolean;
  session: string;
  calendar: ReactNode; tasks: (addTask: ReactNode) => ReactNode; recent: ReactNode;
}) {
  const { language, t } = useI18n();
  const open = useOpen();
  const vn = language === 'vi';
  const words = vn ? vi : en;
  const { book, busy, error, failed, retry, send } = useHabits(true, session);
  const client = useQueryClient();
  const [cleared, clear] = useState(false);
  const query = useQuery({
    queryKey: ['home-layout', session],
    enabled: !!session && !cleared,
    staleTime: Infinity, gcTime: 0, retry: false, networkMode: 'always',
    queryFn: async () => {
      const answer = await call('home.layout', { session });
      if (!answer.ok) throw new Error('Layout unavailable');
      return answer.value as LayoutSnapshot;
    },
  });
  // Until the layout is known, never flash a card the person hid.
  // The main process supplies the earlier arrangement on first use.
  const snapshot = query.data;
  const layout = cleared ? undefined : snapshot?.layout;
  const saving = useRef<LayoutSaving>(null);
  const drawings = useDrawings(state, (layout ?? []).map(({ id }) => id));
  const latestDraft = useRef(draft);
  useLayoutEffect(() => { latestDraft.current = draft; });
  const labels: Record<Card, string> = {
    calendar: t('ownHome.today'), tasks: t('ownHome.tasks'), recent: t('ownHome.recent'),
    garden: words.garden, habits: words.title, water: words.water, focus: words.focus,
    'tasks-today': titleOf('tasks-today', language), 'tasks-week': titleOf('tasks-week', language),
    'tasks-map': titleOf('tasks-map', language), 'day-line': titleOf('day-line', language),
    'week-ahead': titleOf('week-ahead', language),
  };
  const ready = !!layout;
  useLayoutEffect(() => onClear(() => {
    clear(true);
    client.removeQueries({ queryKey: ['home-layout', session] });
  }), [client, session]);
  useLayoutEffect(() => {
    if (!ready) return;
    const controls: LayoutSaving = {
      settled: () => saving.current?.settled() ?? Promise.resolve(true),
      saving: () => saving.current?.saving() ?? false,
    };
    const stop = onSave(controls.settled);
    if (guard) guard.current = controls;
    const preventUpdate = (event: Event) => { if (controls.saving()) event.preventDefault(); };
    window.addEventListener('tuturuuu:before-update', preventUpdate);
    return () => {
      stop();
      window.removeEventListener('tuturuuu:before-update', preventUpdate);
      if (guard) guard.current = null;
    };
  }, [ready, guard]);
  function beforeChange(next: Layout) {
    if (next.some(({ id }) => id === 'tasks') || !latestDraft.current.isOpen()) return null;
    return vn
      ? 'Hãy thêm hoặc bỏ công việc đang viết trước khi ẩn Công việc.'
      : 'Add or discard the task you are writing before you hide Tasks.';
  }
  const today = localDay(new Date());
  function content(id: Card) {
    if (id === 'calendar') return calendar;
    if (id === 'tasks') return tasks(addTask);
    if (id === 'recent') return recent;
    const drawn = localWidgets.find((one) => one === id);
    if (drawn) return <DrawnWidget id={drawn} state={state} drawings={drawings} />;
    if (!book) return failed ? <span role="status">{words.unavailable}</span> : <WidgetPlaceholder />;
    if (id === 'garden') return book.rewardsOff ? null : <Garden xp={book.xp ?? 0} />;
    if (id === 'habits') return (
      <HomeHabits book={book} day={today} send={send} open={() => open({ see: 'habits' })} layout={visible} here={state.here} />
    );
    const habit = book.habits.find((item) => item.id === id);
    return habit && <HabitRow key={today} habit={habit} book={book} day={today} send={send} />;
  }
  const visible = (layout ?? []).filter(({ id }) => id !== 'garden' || (book && !book.rewardsOff));
  const full = spans(visible);
  // Another window may have hidden Tasks. What is being typed stays in sight.
  const isLoose = !!layout && !visible.some(({ id }) => id === 'tasks') && draft.isOpen();
  return (
    <div className="home-widgets">
      {layout && snapshot && (
        <TitleActions>
          <EditHome
            ref={saving}
            language={language}
            layout={layout}
            revision={snapshot.revision}
            labels={labels}
            rewardsOff={!!book?.rewardsOff}
            beforeChange={beforeChange}
            save={async (next, revision) => {
              const answer = await call('home.customize', { session, revision, layout: next });
              return answer.ok ? answer.value as LayoutSnapshot : null;
            }}
            read={async () => {
              const answer = await call('home.layout', { session });
              return answer.ok ? answer.value as LayoutSnapshot : null;
            }}
            show={(next, revision) => void showLayout(client, session, { layout: next, revision })}
          />
        </TitleActions>
      )}
      {query.isError && <div role="alert">{words.unavailable} <Button onClick={() => void query.refetch()}>{words.retry}</Button></div>}
      {failed && <div role="alert">{words.unavailable} <Button onClick={() => retry()}>{words.retry}</Button></div>}
      {error && <p role="alert">{words.error}</p>}
      {!layout && !failed && !query.isError && <WidgetPlaceholder />}
      {isLoose && <div className="mb-4">{addTask}</div>}
      <div className="home-grid">
        {visible.map(({ id }) => (
          <div key={id} data-widget={id} role="group" data-full={full.has(id) ? '' : undefined}>
            {id !== 'calendar' && id !== 'tasks' && <div data-tools="" />}
            <WidgetBoundary failed={words.unavailable}>
              {id === 'water' || id === 'focus'
                ? <fieldset disabled={busy} className="min-w-0">{content(id)}</fieldset>
                : content(id)}
            </WidgetBoundary>
          </div>
        ))}
      </div>
    </div>
  );
}
