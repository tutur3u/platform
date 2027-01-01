import { Button } from '@tuturuuu/ui/button';
import type { MessageKey } from '../../i18n/en';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import type { LumenChanging } from './lumen-change';

type Action = 'addFiles' | 'export' | 'exportAll' | 'backup';
/** An export leaves a file, so a person may wonder what lies on the disk now. */
const OF_A_FILE = {
  cancelled: 'lumenRows.change.nothingSaved',
  unknown: 'lumenRows.export.unknown',
} as const;
/**
 * The app does one of them at a time, whichever page asked. A page that was left
 * is built anew and no longer knows what it started.
 */
let isRunning = false;

/**
 * What a person can do with the data of the project that is open. The app finds
 * the project and asks what has to be asked; the page only names the action.
 */
export function DataActions({
  id,
  actions,
  changing: { isBusy, change, setDone, setProblem },
}: {
  changing: LumenChanging;
  /** Every page is in the document at once, so each has its own. */
  id: 'data-actions' | 'backup-actions';
  actions: readonly Action[];
}) {
  const { t } = useI18n();
  async function run(action: Action) {
    if (isBusy) return;
    if (isRunning) {
      setDone(null);
      setProblem('lumenRows.change.running');
      return;
    }
    isRunning = true;
    try {
      const ending = change(`lumenData.${action}`, {}, {
        done: `lumenRows.${action}.done`,
        ...(action.startsWith('export') && OF_A_FILE),
      });
      // It may take minutes. What became of it takes the place of this.
      setDone('lumenRows.working');
      await ending;
    } finally {
      isRunning = false;
    }
  }
  const words = (part: string) => t(`lumenRows.${part}` as MessageKey);
  return (
    <SettingsSection id={id} title={t('lumenRows.thisProject')}>
      {actions.map((action) => (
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
            onClick={() => void run(action)}
          >
            {words(`${action}.do`)}
          </Button>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
