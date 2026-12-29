import { Button } from '@tuturuuu/ui/button';
import type { MessageKey } from '../../i18n/en';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import type { LumenChanging } from './lumen-change';

const ACTIONS = ['addFiles', 'export', 'exportAll', 'backup'] as const;
/** Said after a no where a person may wonder what lies on the disk now. */
const CANCELLED: Partial<Record<(typeof ACTIONS)[number], MessageKey>> = {
  export: 'lumenRows.change.nothingSaved',
  exportAll: 'lumenRows.change.nothingSaved',
};

/**
 * What a person can do with the data of the project that is open. The app finds
 * the project and asks what has to be asked; the page only names the action.
 */
export function DataActions({ isBusy, change }: LumenChanging) {
  const { t } = useI18n();
  const words = (part: string) => t(`lumenRows.${part}` as MessageKey);
  return (
    <SettingsSection id="data-actions" title={t('lumenRows.thisProject')}>
      {ACTIONS.map((action) => (
        <SettingsRow
          key={action}
          label={words(action)}
          hint={words(`${action}.hint`)}
        >
          {/* It keeps the keyboard's place while it works. */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={isBusy}
            className="aria-disabled:opacity-60"
            onClick={() => {
              if (isBusy) return;
              void change(`lumenData.${action}`, {}, {
                done: `lumenRows.${action}.done`,
                cancelled: CANCELLED[action],
              });
            }}
          >
            {words(`${action}.do`)}
          </Button>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
