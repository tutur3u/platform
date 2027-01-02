import type { SideList } from '../../../../../src/shared/side/list';
import type { useI18n } from '../../i18n';

export type Tool = 'qr' | 'random';

export function toolsList(
  selected: Tool,
  t: ReturnType<typeof useI18n>['t']
): SideList {
  return {
    app: 'tools',
    name: t('tools.title'),
    selected,
    groups: [
      {
        id: 'tools',
        rows: [
          { id: 'qr', text: t('tools.qr'), icon: 'QrCode' },
          { id: 'random', text: t('tools.random'), icon: 'Dices' },
        ],
      },
    ],
  };
}
