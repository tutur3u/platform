import { toast } from '@tuturuuu/ui/sonner';
import type { ReactNode } from 'react';
import { drawnFor, type ThemeId } from '../../../../../src/shared/theme/look';
import { READY_IDS, type ReadyId } from '../../../../../src/shared/theme/ready';
import type { useI18n } from '../../i18n';
import { lookNow, takeTheme } from './look-api';

/** Every theme as a command, a person's own included. */
export function themeCommands(t: ReturnType<typeof useI18n>['t']): { id: string; label: string; icon: ReactNode; words: string; run: () => void }[] {
  const own = lookNow()?.own ?? [];
  const command = (id: ThemeId, name: string) => {
    const { colours, side } = drawnFor({ theme: id, own }, document.documentElement.classList.contains('dark'));
    return {
      id: `theme-${id}`,
      label: t('appearance.use', { name }),
      words: `${id} ${t('looks.words')}`,
      icon: <span aria-hidden="true" className="size-4 rounded-full border" style={{ background: `linear-gradient(135deg, ${side?.stops[1] ?? colours.ground} 50%, ${colours.accent} 50%)` }} />,
      run: () => void takeTheme(id).then(
        (undo) => toast(t('looks.on', { name }), { id: 'look', action: { label: t('app.undo'), onClick: undo } }),
        () => toast.error(t('appearance.failed')),
      ),
    };
  };
  return [
    ...READY_IDS.map((id: ReadyId) => command(id, t(`appearance.theme.${id}`))),
    ...own.map(({ id, name }) => command(id, name)),
  ];
}
