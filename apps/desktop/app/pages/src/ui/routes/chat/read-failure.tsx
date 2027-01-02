import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../../i18n';
import { isWaiting, useUnread } from './why';

export function ReadFailure({
  error,
  isBusy,
  again,
}: {
  error: unknown;
  isBusy: boolean;
  again(): void;
}) {
  const { t } = useI18n();
  const unread = useUnread();
  return (
    <div className="grid justify-items-start gap-2 text-sm">
      <p
        role={isWaiting(error) ? 'status' : 'alert'}
        className={isWaiting(error) ? 'text-muted-foreground' : undefined}
      >
        {unread(error)}
      </p>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={isBusy}
        onClick={again}
      >
        {t('chat.app.readAgain')}
      </Button>
    </div>
  );
}
