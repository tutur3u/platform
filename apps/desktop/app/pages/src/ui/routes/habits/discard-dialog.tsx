import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { useI18n } from '../../i18n';
import { amount, wordsFor } from './amounts';
import { HabitDialog } from './dialog';
import type { Send } from './log-dialog';

/** Nothing on a timer is dropped without asking, not even its first minute. */
export function DiscardDialog({
  elapsed,
  send,
  close,
  enter,
}: {
  elapsed: number;
  send: Send;
  close: () => void;
  enter: () => void;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [problem, explain] = useState('');
  const [busy, wait] = useState(false);
  return (
    <HabitDialog
      title={t.cancel}
      description={`${t.discardHint} ${amount({ id: 'focus', kind: 'time' }, Math.max(0, elapsed), language)}`}
      close={close}
      cancel={t.keepTimer}
      action={t.cancel}
      problem={problem}
      busy={busy}
      submit={async () => {
        wait(true);
        const done = await send({ type: 'cancel' });
        wait(false);
        if (done) close();
        else explain(t.error);
      }}
      extra={
        <Button type="button" variant="ghost" onClick={enter}>
          {t.enterTime}
        </Button>
      }
    />
  );
}
