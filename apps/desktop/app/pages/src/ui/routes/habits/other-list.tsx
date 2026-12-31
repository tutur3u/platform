import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { wordsFor } from './amounts';

/** Says that the same person has another list, and nothing of what is in it. */
export function OtherList({ local }: { local: boolean }) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [isFailed, setFailed] = useState(false);
  async function go() {
    setFailed(false);
    const answer = await call('habits.place', { place: local ? 'account' : 'mac' });
    // The window loads this page anew, so mostly no answer comes back to it.
    if (!answer.ok && answer.why !== 'unknown') setFailed(true);
  }
  return (
    <div className="text-muted-foreground text-sm">
      <div className="flex flex-wrap items-center gap-x-2">
        <p role="status">{local ? t.inAccount : t.onThisMac}</p>
        <Button data-habits-switch="" variant="link" size="sm" className="h-7 px-0" onClick={go}>
          {local ? t.toAccount : t.toThisMac}
        </Button>
      </div>
      {isFailed && <p role="alert">{t.notSwitched}</p>}
    </div>
  );
}
