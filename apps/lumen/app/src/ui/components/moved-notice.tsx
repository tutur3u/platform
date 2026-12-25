import { useRouterState } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { MOVED_ADDRESS } from '../i18n/moved';
import { desktopBridge, useDesktopStatus } from './desktop-updates';
import { QuietLine } from './quiet-line';

/** How often it looks whether the person is free, while the line still has to be shown. */
const EVERY = 5_000;

function useWords(data: 'stays' | 'move' | undefined) {
  const { t } = useI18n();
  return data ? `${t('moved.line')} ${t(data === 'move' ? 'moved.move' : 'moved.stays')}` : '';
}

/** Nothing is open, being written, typed, imported or said, and no other line stands at the bottom. In doubt it waits. */
export async function undisturbed(): Promise<boolean> {
  if (!document.hasFocus() || document.querySelector('[role=dialog],[role=alertdialog],.chat-window,[data-shell-page]>[role=status]:not([data-moved])')) return false;
  if (!window.lumenHolding || !window.lumenOccupied) return false;
  try {
    return !(await window.lumenHolding()) && !(await window.lumenOccupied());
  } catch {
    return false;
  }
}

/** Whether a line may stand at the bottom now. It looks again and again while one is due. The chat page has no place for it. */
export function useQuietMoment(due: boolean) {
  const inChat = useRouterState({ select: ({ location }) => location.pathname === '/chat' });
  const wanted = due && !inChat;
  const [free, setFree] = useState(false);
  useEffect(() => {
    if (!wanted) return setFree(false);
    let gone = false;
    const look = () => void undisturbed().then((now) => { if (!gone) setFree(now); });
    look();
    const timer = setInterval(look, EVERY);
    return () => { gone = true; clearInterval(timer); };
  }, [wanted]);
  return wanted && free;
}

/** One quiet line, once for each version of Lumen, and only in the Mac app. It waits until nothing is going on.
 * It counts as shown once it was closed or stood in front for its whole time, not when something else came over it. */
export function MovedLine() {
  const { t } = useI18n();
  const bridge = desktopBridge();
  const moved = useDesktopStatus(bridge).data?.moved;
  const words = useWords(moved?.data);
  const [closed, setClosed] = useState(false);
  const free = useQuietMoment(Boolean(moved && !moved.shown) && !closed);
  if (!free) return null;
  return (
    <QuietLine action={t('moved.get')} later={t('moved.later')} onAction={() => window.open(MOVED_ADDRESS, '_blank', 'noreferrer')}
      onClose={() => { setClosed(true); void bridge?.moved().catch(() => {}); }}>{words}</QuietLine>
  );
}

/** The same words in About, for as long as they are true. */
export function MovedRow() {
  const { t } = useI18n();
  const words = useWords(useDesktopStatus(desktopBridge()).data?.moved?.data);
  if (!words) return null;
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 text-sm md:p-5">
      <p className="min-w-40 flex-1">{words}</p>
      <Button asChild size="sm" variant="outline"><a href={MOVED_ADDRESS} target="_blank" rel="noreferrer">{t('moved.get')}</a></Button>
    </section>
  );
}
