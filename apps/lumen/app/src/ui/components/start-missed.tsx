import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import type { NotReady } from '../../workspaces/catalog';
import { useI18n } from '../i18n';
import { type MissedStart, takeMissed } from '../lib/start-page';

const WHY = { folder: 'spaces.missedFolder', database: 'spaces.missedDatabase', unreadable: 'spaces.missedUnreadable' } as const satisfies Record<NotReady, string>;

/** Says why another project than the usual one opened with Lumen. It stays until it is closed, as nobody may be looking while Lumen starts. */
export function StartMissed() {
  const { t } = useI18n();
  const missed = useRef<MissedStart | undefined>(undefined);
  useEffect(() => {
    // In another language it is said again, in the same place.
    missed.current ??= takeMissed();
    if (!missed.current) return;
    const { id, name, why, opened } = missed.current;
    toast.warning(t('spaces.missed', { name }), {
      id: 'start-missed', duration: Infinity, description: [opened && t('spaces.missedOpened', { name: opened }), t(WHY[why])].filter(Boolean).join(' '),
      action: { label: t('spaces.missedTry'), onClick: () => location.assign(`/project/${id}`) }, onDismiss: () => { missed.current = undefined; },
    });
  }, [t]);
  return null;
}
