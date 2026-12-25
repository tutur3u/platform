import { useState } from 'react';
import { useI18n } from '../i18n';
import { desktopBridge, useDesktopStatus } from './desktop-updates';
import { useQuietMoment } from './moved-notice';
import { QuietLine } from './quiet-line';
import { useUpgrade } from './upgrade-row';

/** The offer as one quiet line, once. It comes after the notice when both are due. One press starts the upgrade, and Settings shows how far it is. */
export function UpgradeLine({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const bridge = desktopBridge();
  const desktop = useDesktopStatus(bridge).data;
  const { status, start, shown } = useUpgrade(bridge?.upgrade);
  const [closed, setClosed] = useState(false);
  const due = Boolean(desktop && !(desktop.moved && !desktop.moved.shown) && status?.phase === 'offered' && !status.shown && !closed);
  if (!useQuietMoment(due)) return null;
  return (
    <QuietLine action={t('toTuturuuu.button')} later={t('moved.later')} onAction={() => { onOpen(); void start().catch(() => {}); }}
      onClose={() => { setClosed(true); void shown().catch(() => {}); }}>{t('toTuturuuu.line')} {status?.phase === 'offered' && status.mayHave ? `${t('toTuturuuu.mayHave')} ` : ''}{t('toTuturuuu.onlyUnused')} {t('toTuturuuu.readable')}</QuietLine>
  );
}
