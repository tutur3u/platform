import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Component, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, onClear, onSave } from '../../this-mac';
import { editor } from '../../../../../src/shared/home-editor';
import { type Card, type Layout, type LayoutSnapshot, spans } from '../../../../../src/shared/home-layout';
import { localDay } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { Garden } from '../habits/garden';
import { useOpen } from './home-api';
import { HabitRow } from '../habits';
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

export type LayoutGuard = { current: Pick<ReturnType<typeof editor>, 'settled' | 'saving'> | null };

export function Cards({ calendar, tasks, recent, recentTitle, session, guard }: {
  guard?: LayoutGuard;
  recentTitle: boolean;
  session: string;
  calendar: ReactNode; tasks: ReactNode; recent: ReactNode;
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
  const toolbar = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof editor> | null>(null);
  const labels: Record<Card, string> = {
    calendar: t('ownHome.today'), tasks: t('ownHome.tasks'), recent: t('ownHome.recent'),
    garden: words.garden, habits: words.title, water: words.water, focus: words.focus,
  };
  const ready = !!layout;
  useLayoutEffect(() => onClear(() => {
    controller.current?.close();
    clear(true);
    client.removeQueries({ queryKey: ['home-layout', session] });
  }), [client, session]);
  useLayoutEffect(() => {
    if (!session || !layout || !snapshot || !toolbar.current || !grid.current) return;
    let active = true;
    const controls = editor({
      language, labels, toolbar: toolbar.current, grid: grid.current,

      saved(message) {
        const id = toast.success(message);
        return () => toast.dismiss(id);
      },
      read: async () => {
        const answer = await call('home.layout', { session });
        return answer.ok ? answer.value as LayoutSnapshot : null;
      },
      show(next, revision) { if (active) client.setQueryData(['home-layout', session], { layout: next, revision }); },
      save: async (next, revision) => {
        const answer = await call('home.customize', { session, revision, layout: next });
        if (!active || !answer.ok) return null;
        return answer.value as LayoutSnapshot;
      },
    }, { revision: snapshot.revision, layout });
    controller.current = controls;
    const stop = onSave(controls.settled);
    if (guard) guard.current = controls;
    const preventUpdate = (event: Event) => { if (controls.saving()) event.preventDefault(); };
    window.addEventListener('tuturuuu:before-update', preventUpdate);

    return () => {
      active = false;
      stop();
      window.removeEventListener('tuturuuu:before-update', preventUpdate);
      if (guard) guard.current = null;
      controls.close();
      controller.current = null;
    };
  }, [client, session, ready, language, guard]);
  useLayoutEffect(() => {
    controller.current?.rewards(!book || !!book.rewardsOff);
    controller.current?.attach();
  }, [snapshot, ready, !!book, book?.rewardsOff, language, recentTitle]);
  const today = localDay(new Date());
  function content(id: Card) {
    if (id === 'calendar') return calendar;
    if (id === 'tasks') return tasks;
    if (id === 'recent') return recent;
    if (!book) return failed ? <span role="status">{words.unavailable}</span> : <WidgetPlaceholder />;
    if (id === 'garden') return book.rewardsOff ? null : <Garden xp={book.xp ?? 0} />;
    if (id === 'habits') return (
      <section data-widget-title="" className="flex flex-wrap items-center justify-between">
        <div data-tools="" />
        <h2><Button variant="outline" onClick={() => open({ see: 'habits' })}>{words.title}</Button></h2>
        <span>{book.completed} · {words.completed}</span>
      </section>
    );
    const habit = book.habits.find((item) => item.id === id);
    return habit && <HabitRow key={today} habit={habit} book={book} day={today} send={send} />;
  }
  const visible = (layout ?? []).filter(({ id }) => id !== 'garden' || (book && !book.rewardsOff));
  const full = spans(visible);
  return (
    <div data-home-widgets="">
      {layout && <div ref={toolbar} role="group" aria-label={vn ? 'Sửa Trang chủ' : 'Edit Home'} />}
      {query.isError && <div role="alert">{words.unavailable} <Button onClick={() => void query.refetch()}>{words.retry}</Button></div>}
      {failed && <div role="alert">{words.unavailable} <Button onClick={() => retry()}>{words.retry}</Button></div>}
      {error && <p role="alert">{words.error}</p>}
      {!layout && !failed && !query.isError && <WidgetPlaceholder />}
      <div ref={grid} data-home-grid="">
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
