import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useState } from 'react';
import { type Card, cards, defaults, move } from '../../../../../src/shared/habit-home';
import { localDay } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { Garden } from '../habits/garden';
import { useOpen } from './home-api';
import { HabitRow } from '../habits';
import { useHabits } from '../habits/use-habits';
import { en, vi } from '../habits/words';

export function Cards({ calendar, tasks, recent }: {
  calendar: ReactNode; tasks: ReactNode; recent: ReactNode;
}) {
  const { language, t } = useI18n();
  const open = useOpen();
  const vn = language === 'vi';
  const words = vn ? vi : en;
  const { book, busy, error, failed, retry, send } = useHabits(true);
  const [editing, edit] = useState(false);
  const layout = book ? (book.layout ?? defaults()) : [];
  const labels: Record<Card, string> = {
    calendar: t('ownHome.today'), tasks: t('ownHome.tasks'), recent: t('ownHome.recent'),
    garden: words.garden, habits: words.title, water: words.water, focus: words.focus,
  };
  const today = localDay(new Date());
  function content(id: Card) {
    if (id === 'calendar') return calendar;
    if (id === 'tasks') return tasks;
    if (id === 'recent') return recent;
    if (!book) return null;
    if (id === 'garden') return book.rewardsOff ? null : <Garden xp={book.xp ?? 0} />;
    if (id === 'habits') return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <h2><Button variant="outline" onClick={() => open({ see: 'habits' })}>{words.title}</Button></h2>
        <span>{book.completed} · {words.completed}</span>
      </section>
    );
    const habit = book.habits.find((item) => item.id === id);
    return habit && <HabitRow key={today} habit={habit} book={book} day={today} send={send} />;
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      {book && <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" aria-expanded={editing} onClick={() => edit(!editing)}>
          {editing ? words.done : vn ? 'Sắp xếp Trang chủ' : 'Arrange Home'}
        </Button>
        {editing && <Button size="sm" variant="ghost" onClick={() => send(defaults())}>
          {vn ? 'Đặt lại' : 'Reset'}
        </Button>}
      </div>}
      {editing && book && <div className="space-y-2 rounded-xl border p-3">
        {layout.map(({ id, wide }, index) => (
          <div role="group" aria-label={labels[id]} className="flex flex-wrap items-center gap-2" key={id}>
            <span className="mr-auto text-sm">{labels[id]}</span>
            <Button size="sm" variant="ghost" disabled={!index} onClick={() => send(move(layout, index, -1))}>
              {vn ? 'Lên' : 'Up'}
            </Button>
            <Button size="sm" variant="ghost" disabled={index === layout.length - 1} onClick={() => send(move(layout, index, 1))}>
              {vn ? 'Xuống' : 'Down'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => send(layout.map((card) =>
              card.id === id ? { id, wide: !wide } : card))}>
              {wide ? (vn ? 'Thu gọn' : 'Half width') : (vn ? 'Mở rộng' : 'Full width')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => send(layout.filter((card) => card.id !== id))}>
              {vn ? 'Gỡ' : 'Remove'}
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {cards.filter((id) => !(id === 'garden' && book.rewardsOff) && !layout.some((card) => card.id === id)).map((id) => (
            <Button key={id} size="sm" variant="outline" onClick={() => send([...layout, { id, wide: false }])}>
              + {labels[id]}
            </Button>
          ))}
        </div>
      </div>}
      {failed && <div role="alert">{words.unavailable} <Button onClick={() => retry()}>{words.retry}</Button></div>}
      {error && <p role="alert">{words.error}</p>}
      <div className="grid items-start gap-x-10 gap-y-7 @3xl:grid-cols-2">
        {layout.map(({ id, wide }) => {
          const node = content(id);
          return node && <div key={id} className={wide ? 'min-w-0 @3xl:col-span-2' : 'min-w-0'}>{node}</div>;
        })}
      </div>
    </fieldset>
  );
}
