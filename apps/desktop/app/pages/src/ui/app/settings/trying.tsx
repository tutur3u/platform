import { FlaskConical, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../../i18n';
import { useKept } from './mac-api';

/** Said once: whoever closes it does not see it again on this Mac. */
export function Trying() {
  const { t } = useI18n();
  const { isKnown, kept, keep } = useKept();
  if (!isKnown || kept['notice.trying']) return null;
  return (
    <div
      role="note"
      className="mb-8 flex items-start gap-3 rounded-xl border bg-card p-4 text-sm leading-5"
    >
      <FlaskConical
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <p className="flex-1 text-pretty">{t('whatsNew.trying')}</p>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="-my-1 size-7 shrink-0 text-muted-foreground"
        aria-label={t('app.close')}
        title={t('app.close')}
        onClick={() => keep('notice.trying', true)}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
