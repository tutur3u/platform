import { RotateCcw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { InBar } from './in-bar';

/**
 * A page of Settings: its groups, one below the other. With `restore` the bar
 * offers to put every setting of the page back to how it comes.
 */
export function SettingsColumn({
  hint,
  restore,
  children,
}: {
  /** At most one short line, for what the groups cannot say. */
  hint?: ReactNode;
  restore?: {
    /** Nothing differs, so there is nothing to put back. */
    isDefault: boolean;
    run: () => void;
  };
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="settings-column">
      {restore && (
        <InBar>
          {/* It stays where it is when all is restored, and so does the keyboard. */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="settings-restore"
            aria-disabled={restore.isDefault}
            onClick={() => {
              if (!restore.isDefault) restore.run();
            }}
          >
            <RotateCcw aria-hidden="true" />
            {t('settings.restore')}
          </Button>
        </InBar>
      )}
      {hint && <p className="settings-column-hint">{hint}</p>}
      {children}
    </div>
  );
}
