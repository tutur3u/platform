import { standalone } from '../../standalone';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@tuturuuu/ui/button';
import { RotateCw, X } from '@tuturuuu/icons/lucide';
import { useI18n } from '../i18n';
import { connection } from '../api';

export function Relaunch() {
  const { t } = useI18n();
  const offline = useSyncExternalStore(connection.subscribe, connection.read);
  const [help, setHelp] = useState(false);
  if (!offline) return null;
  return (
    <aside className="fixed inset-x-3 bottom-4 z-[100] mx-auto flex max-w-lg flex-wrap items-center gap-3 rounded-xl border bg-popover p-3 text-popover-foreground text-sm shadow-lg" role="alert">
      <span className="flex-1">{t(offline === 'unauthorized' ? 'error.unauthorized' : 'error.offline')}</span>
      {standalone ? (
        <p className="basis-full">
          {t('review.restartTerminal')}{' '}
          <code>{navigator.userAgent.includes('Windows') ? 'lumen start' : '~/.local/bin/lumen start'}</code>
        </p>
      ) : (
      <Button size="sm" onClick={() => {setHelp(true); window.location.assign('lumen://open');}}>
        <RotateCw />{t('review.relaunch')}
      </Button>
      )}
      <Button size="icon" variant="ghost" aria-label={t('review.dismiss')} onClick={()=>{setHelp(false);connection.set(false);}}><X /></Button>
      {help && <p className="basis-full text-muted-foreground text-xs">{t('review.fallback')}</p>}
    </aside>
  );
}
